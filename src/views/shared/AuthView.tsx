import { FraseDeAceite } from "@/components/politicas/LinksDasPoliticas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { branding } from "@/config/branding";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  ESPACOS_NO_INICIO_DO_EMAIL,
  apararEmailColado,
} from "@/lib/aparar-email-colado";
import { cpfValido, formatarCpf } from "@/lib/cpf";
import {
  googleLigadoNestaLoja,
  mensagemComDicaGoogle,
  navegadorInternoDaMeta,
} from "@/lib/google-login";
import {
  MENSAGEM_CREDENCIAIS_CLIENTE,
  MENSAGEM_ERRO_LOGIN_GENERICA,
} from "@/lib/mensagens-auth";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import {
  mensagemDoErroDePasskey,
  passkeyLigadoNestaLoja,
} from "@/lib/passkey-login";
import {
  MENSAGEM_TELEFONE_ESTRANGEIRO,
  celularBrasileiroCompleto,
  mascaraTelefoneDoCadastro,
  mensagemDeWhatsappIncompleto,
  telefoneEstrangeiroNaEntrada,
} from "@/lib/telefone-br";
import {
  MENSAGEM_SENHA_LONGA,
  senhaPassaDoTetoDoServidor,
} from "@/lib/teto-da-senha";
import type { View } from "@/types";
import { type Variants, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Fingerprint,
  IdCard,
  Loader2,
  Lock,
  Mail,
  Smartphone,
  Sparkles,
  User,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { ContextoDoAcessoDesktop } from "./ContextoDoAcessoDesktop";

interface AuthViewProps {
  onNavigate: (view: View) => void;
  onSuccess?: (origem?: "recuperacao") => void;
  onPasswordRecoveryPendingChange?: (pendente: boolean) => void;
}

// Mesma frase no aviso (toast) e embaixo do campo de senha do cadastro.
const MENSAGEM_SENHA_CURTA = "A senha deve ter pelo menos 8 caracteres.";

// A frase do campo de senha do cadastro: curta ou longa demais. Calculada pela
// senha que está no campo (o erro some assim que ela muda), então nunca diz o
// motivo errado.
function mensagemDaSenhaRecusada(senha: string): string {
  return senhaPassaDoTetoDoServidor(senha)
    ? MENSAGEM_SENHA_LONGA
    : MENSAGEM_SENHA_CURTA;
}

// A mesma regra de type="email" do HTML, com escapes para o pattern (modo v).
const PADRAO_DO_EMAIL = String.raw`[a-zA-Z0-9.!#$%&'*+\/=?^_\x60\{\|\}~\-]+@[a-zA-Z0-9](?:[a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?)*`;

const containerVariants: Variants = {
  hidden: { opacity: 0, y: 30 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.8,
      ease: [0.16, 1, 0.3, 1],
      staggerChildren: 0.12,
    },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, ease: "easeOut" },
  },
};

// PEÇA 4 (12/09/2026) — a frase antiga ("O seu acesso VIP aos achadinhos
// mais baratos da região.") estava CRAVADA aqui e ia igual para toda loja
// hospedada por este mesmo build (a Savy Collection vende roupa; a IKCOUS
// não é a única loja). `store_config`/`v_store_config` não têm uma coluna
// dedicada de "descrição da loja" (conferido no schema: só storeName,
// storeCity, storeState, shareText, businessHours — nada de description/
// tagline), então o subtítulo passa a citar o `storeName` que a ficha da
// loja já entrega (o mesmo campo que o rodapé desta tela usa, ~linha 795).
// Sem storeName configurado, cai num texto NEUTRO — serve a qualquer ramo
// (roupa, papelaria, brinquedo) e não promete preço nem região.
function subtituloBoasVindas(storeName: string | undefined | null): string {
  const nome = storeName?.trim();
  return nome
    ? `Entre para acompanhar seus pedidos e novidades da ${nome}.`
    : "Entre para acompanhar seus pedidos e novidades da loja.";
}

// Intervalo FIXO e do app entre dois envios do link de recuperação. Não é o
// tempo do servidor: o limite dele só dispara para quem tem conta, e ecoar
// esse tempo na tela reabriria a enumeração de e-mails (#120).
const INTERVALO_REENVIO_RECUPERACAO_S = 60;
const PRAZO_PARA_ABRIR_LOGIN_DO_PAINEL_MS = 8_000;
const AVISO_DO_LINK_DE_RECUPERACAO =
  "Este link expirou ou já foi usado. Se você pediu mais de um, só vale o do e-mail mais recente. Se precisar, peça um novo abaixo (pode ser preciso esperar 1 minuto entre um pedido e outro).";

const chaveDoEmail = (email: string) => email.trim().toLowerCase();

// A confirmação e a recuperação compartilham o relógio e sua limpeza.
function useEsperaDoReenvio(intervalo: number, email: string) {
  const [prazos, setPrazos] = useState(
    () => new Map<string, [number, number]>(),
  );
  const espera = prazos.get(chaveDoEmail(email))?.[1] ?? 0;
  const contando = prazos.size > 0;
  const comecarEspera = (endereco: string) => {
    const fim = Date.now() + intervalo * 1000;
    setPrazos((anteriores) =>
      new Map(anteriores).set(chaveDoEmail(endereco), [fim, intervalo]),
    );
  };

  useEffect(() => {
    if (!contando) return;
    // Usa a hora real: o navegador pode congelar os tiques em segundo plano.
    const atualizar = () => {
      const agora = Date.now();
      setPrazos((anteriores) => {
        const ativos = new Map<string, [number, number]>();
        for (const [endereco, [fim]] of anteriores) {
          const segundos = Math.min(intervalo, Math.ceil((fim - agora) / 1000));
          if (segundos > 0) ativos.set(endereco, [fim, segundos]);
        }
        return ativos;
      });
    };
    const relogio = setInterval(atualizar, 1000);
    document.addEventListener("visibilitychange", atualizar);
    window.addEventListener("pageshow", atualizar);
    return () => {
      clearInterval(relogio);
      document.removeEventListener("visibilitychange", atualizar);
      window.removeEventListener("pageshow", atualizar);
    };
  }, [contando, intervalo]);

  return { espera, emEspera: espera > 0, comecarEspera };
}

export function AuthView({
  onNavigate,
  onSuccess,
  onPasswordRecoveryPendingChange,
}: AuthViewProps) {
  const reduzirMovimento = useReducedMotion();
  const { config } = useStore();
  const contextoDesktop = (
    <ContextoDoAcessoDesktop
      nome={config.storeName?.trim() || branding.appName}
      logoUrl={config.logoUrl}
    />
  );
  const {
    user,
    login,
    loginComGoogle,
    entrarComPasskey,
    mensagemRetornoGoogle,
    restaurarDestinoGoogle,
    signUp,
    resetPassword,
    updatePassword,
    logout,
    resendConfirmationEmail,
    isPasswordRecovery,
    setIsPasswordRecovery,
    estadoDaRecuperacao,
    tentarValidarLinkDeRecuperacao,
    linkDeRecuperacaoVencido,
    limparLinkDeRecuperacaoVencido,
    linkDeConfirmacaoVencido,
    limparLinkDeConfirmacaoVencido,
  } = useAuth();
  // Link de "esqueci a senha" vencido ou já usado: em vez de "Nova Senha" (que
  // sem sessão nunca funciona), abre "Recuperar" com o aviso. O aviso é
  // guardado AQUI (e a flag do contexto é devolvida logo abaixo) para
  // sobreviver à digitação do e-mail e a um novo desmontar da tela.
  //
  // O link de CONFIRMAÇÃO de cadastro vencido (sem `type=recovery`) não é
  // "esqueci a senha": abre a tela de ENTRAR com o aviso dele, que diz a
  // verdade provável (já usado: é só entrar). O reenvio da confirmação já
  // existe, no erro "e-mail ainda não confirmado" do próprio login.
  //
  // Os dois avisos lembram que só vale o e-mail MAIS RECENTE: cada pedido novo
  // troca o link anterior no servidor, e quem abre o antigo vê "expirou" sem
  // saber que o bom já está na caixa de entrada.
  const [avisoDoLink, setAvisoDoLink] = useState<string | null>(
    linkDeRecuperacaoVencido && !isPasswordRecovery
      ? AVISO_DO_LINK_DE_RECUPERACAO
      : linkDeConfirmacaoVencido
        ? "Esse link já foi usado ou venceu. Se você já confirmou seu cadastro, é só entrar. Se pediu mais de um e-mail, vale só o mais recente."
        : null,
  );
  const [viewMode, setViewModeAtual] = useState<
    "login" | "signup" | "forgot" | "reset-prompt" | "new-password"
  >(
    isPasswordRecovery
      ? "new-password"
      : linkDeRecuperacaoVencido ||
          new URLSearchParams(globalThis.location.search).get("modo") ===
            "recuperar"
        ? "forgot"
        : "login",
  );
  const [password, setPassword] = useState("");
  const [confirmaSenha, setConfirmaSenha] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saindoDaRecuperacao, setSaindoDaRecuperacao] = useState(false);
  const telaMontada = useRef(false);
  const prazoDaSaida = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    telaMontada.current = true;
    return () => {
      telaMontada.current = false;
      if (prazoDaSaida.current !== null) {
        clearTimeout(prazoDaSaida.current);
        prazoDaSaida.current = null;
      }
    };
  }, []);
  // Sair e voltar ao mesmo modo também começa outro fluxo.
  const fluxoDaTela = useRef(0);
  const setViewMode = useCallback((modo: typeof viewMode) => {
    fluxoDaTela.current += 1;
    setPassword("");
    setConfirmaSenha("");
    setShowPassword(false);
    setErroPasskey(null);
    setViewModeAtual(modo);
  }, []);

  const voltarDaRecuperacao = () => {
    const origem = new URLSearchParams(globalThis.location.search).get(
      "origem",
    );
    if (origem === "painel") {
      onNavigate("admin-login");
      return true;
    }
    setViewMode("login");
    return false;
  };

  useEffect(() => {
    if (linkDeRecuperacaoVencido) limparLinkDeRecuperacaoVencido();
  }, [linkDeRecuperacaoVencido, limparLinkDeRecuperacaoVencido]);

  useEffect(() => {
    if (linkDeConfirmacaoVencido) limparLinkDeConfirmacaoVencido();
  }, [linkDeConfirmacaoVencido, limparLinkDeConfirmacaoVencido]);

  // Sync viewMode if password recovery mode is detected asynchronously
  useEffect(() => {
    if (isPasswordRecovery) {
      console.log(
        "[AuthView] Async recovery mode detected. Switching to new-password view.",
      );
      setViewMode("new-password");
    }
  }, [isPasswordRecovery, setViewMode]);

  const temUsuario = !!user;
  const recuperacaoValidando =
    viewMode === "new-password" && estadoDaRecuperacao === "validando";
  const recuperacaoComErroDeRede =
    viewMode === "new-password" && estadoDaRecuperacao === "erro-rede";
  const aguardandoValidacaoDoLink =
    recuperacaoValidando || recuperacaoComErroDeRede;
  useEffect(() => {
    // Só sai de Nova Senha após a recuperação acabar: não antecipa a chegada
    // da sessão de um link válido. Cobre também a saída em outra aba.
    if (
      viewMode === "new-password" &&
      !saindoDaRecuperacao &&
      !isPasswordRecovery &&
      (linkDeRecuperacaoVencido || !temUsuario)
    ) {
      setAvisoDoLink(AVISO_DO_LINK_DE_RECUPERACAO);
      setViewMode("forgot");
    }
  }, [
    viewMode,
    saindoDaRecuperacao,
    isPasswordRecovery,
    linkDeRecuperacaoVencido,
    temUsuario,
    setViewMode,
  ]);

  const navegadorInterno = navegadorInternoDaMeta();
  const [googleLigado, setGoogleLigado] = useState(false);
  const [entrandoGoogle, setEntrandoGoogle] = useState(false);
  const [erroGoogle, setErroGoogle] = useState<string | null>(null);
  const googleEmCurso = useRef(false);
  const mostrarBotaoGoogle = googleLigado && !navegadorInterno;
  useEffect(() => {
    let ativa = true;
    void googleLigadoNestaLoja().then((ligado) => {
      if (ativa) setGoogleLigado(ligado);
    });
    return () => {
      ativa = false;
    };
  }, []);
  useEffect(() => {
    // Voltar do Google com o botão do navegador restaura ESTA página do
    // histórico (bfcache) com o botão ainda em "Abrindo Google…", e a
    // saída para o Google nunca solta a trava. Só `persisted` indica essa
    // restauração; foco e visibilidade também ocorrem numa tentativa legítima.
    const aoRestaurarDoHistorico = (evento: PageTransitionEvent) => {
      if (!evento.persisted) return;
      googleEmCurso.current = false;
      setEntrandoGoogle(false);
    };
    window.addEventListener("pageshow", aoRestaurarDoHistorico);
    return () => window.removeEventListener("pageshow", aoRestaurarDoHistorico);
  }, []);
  const entrarComGoogle = async () => {
    if (googleEmCurso.current) return;
    googleEmCurso.current = true;
    setEntrandoGoogle(true);
    setErroGoogle(null);
    try {
      if (await loginComGoogle()) return; // Vai sair da loja: não libera outro clique.
    } catch {
      /* Nunca ecoa texto do provedor. */
    }
    googleEmCurso.current = false;
    setEntrandoGoogle(false);
    setErroGoogle(
      "Não foi possível entrar com o Google. Você pode usar e-mail e senha ou tentar de novo.",
    );
  };
  const [passkeyLigado, setPasskeyLigado] = useState(false);
  const [entrandoPasskey, setEntrandoPasskey] = useState(false);
  const [erroPasskey, setErroPasskey] = useState<string | null>(null);
  const passkeyEmCurso = useRef(false);
  useEffect(() => {
    let ativa = true;
    void passkeyLigadoNestaLoja().then((ligado) => {
      if (ativa) setPasskeyLigado(ligado);
    });
    return () => {
      ativa = false;
    };
  }, []);
  const handleEntrarComPasskey = async () => {
    if (passkeyEmCurso.current || !entrarComPasskey) return;
    const fluxoEnviado = fluxoDaTela.current;
    passkeyEmCurso.current = true;
    setEntrandoPasskey(true);
    setErroPasskey(null);
    try {
      const resultado = await entrarComPasskey();
      if (!telaMontada.current || fluxoDaTela.current !== fluxoEnviado) return;
      if (!resultado.ok) {
        setErroPasskey(resultado.mensagem ?? mensagemDoErroDePasskey(null));
      }
      // Em sucesso, a sessão entra por onAuthStateChange e o efeito de `user`
      // redireciona sem oferecer novo cadastro de passkey.
    } catch (erro) {
      if (!telaMontada.current || fluxoDaTela.current !== fluxoEnviado) return;
      setErroPasskey(mensagemDoErroDePasskey(erro));
    } finally {
      passkeyEmCurso.current = false;
      if (telaMontada.current) setEntrandoPasskey(false);
    }
  };
  const isLogin = viewMode === "login";
  // O aviso do link de recuperação vive na tela "Recuperar"; o do link de
  // confirmação vencido vive na tela de entrar.
  const avisoVisivel =
    avisoDoLink !== null && (viewMode === "forgot" || viewMode === "login");
  const [email, setEmail] = useState("");
  const campoEmail = useRef<HTMLInputElement>(null);
  const [selecaoDoEmail, setSelecaoDoEmail] = useState<Parameters<
    HTMLInputElement["setSelectionRange"]
  > | null>(null);

  useLayoutEffect(() => {
    const campo = campoEmail.current;
    if (campo && document.activeElement === campo && selecaoDoEmail) {
      campo.setSelectionRange(...selecaoDoEmail);
    }
  }, [selecaoDoEmail]);

  // Espelho do campo para as respostas assíncronas do login: um closure de
  // `email` fica velho se a pessoa corrige o e-mail enquanto espera.
  const emailAtual = useRef(email);
  useLayoutEffect(() => {
    emailAtual.current = email;
  }, [email]);
  const [fullName, setFullName] = useState("");

  useEffect(() => {
    if (
      user &&
      !isPasswordRecovery &&
      !linkDeRecuperacaoVencido &&
      viewMode !== "forgot" &&
      viewMode !== "reset-prompt"
    ) {
      console.log("[AuthView] User session detected. Redirecting to success.");
      restaurarDestinoGoogle?.();
      if (onSuccess) onSuccess();
      else onNavigate("profile");
    }
  }, [
    user,
    isPasswordRecovery,
    linkDeRecuperacaoVencido,
    viewMode,
    restaurarDestinoGoogle,
    onSuccess,
    onNavigate,
  ]);
  const [phone, setPhone] = useState("");
  // CPF é OPCIONAL no cadastro (23/09/2026, "o CPF mora na conta"): vazio
  // segue o cadastro normal; preenchido e INVÁLIDO marca erro no campo e
  // não envia — a mesma régua (`cpfValido`) que o checkout e o perfil já
  // usam, para a pessoa nunca ler "CPF inválido" em três lugares
  // diferentes com critérios diferentes.
  const [cpf, setCpf] = useState("");
  const [cpfErro, setCpfErro] = useState(false);
  // WhatsApp incompleto e senha curta no cadastro: além do toast (que some),
  // o campo é marcado, ganha a mensagem embaixo e recebe o foco — o mesmo
  // padrão do CPF acima. O WhatsApp guarda a frase (ela muda se faltou 1
  // dígito ou mais).
  const [whatsappErro, setWhatsappErro] = useState<string | null>(null);
  const [senhaErro, setSenhaErro] = useState(false);
  const [nomeErro, setNomeErro] = useState(false);
  const [novaSenhaErro, setNovaSenhaErro] = useState(false);
  const [confirmacaoErro, setConfirmacaoErro] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const envioEmCurso = useRef(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [emailDaConfirmacao, setEmailDaConfirmacao] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  // #200 — distingue, dentro do erro de login, o caso "e-mail ainda não
  // confirmado" (ver handleSubmit) para exibir o botão de reenvio SÓ nele.
  // O oráculo que separa esse caso de "credenciais incorretas" já existia
  // antes desta issue; aqui só guardamos qual dos dois foi o motivo.
  const [emailNaoConfirmado, setEmailNaoConfirmado] = useState(false);

  // No Cadastro e no Esqueci a senha do cliente, o Voltar do Android volta
  // para Entrar sem apagar o e-mail em vez de sair de /auth. Fica desligado na
  // recuperação vinda do painel (onde o Voltar retorna ao login do painel), no
  // link de nova senha e nas telas de confirmação já concluídas.
  const origemPainel =
    new URLSearchParams(globalThis.location.search).get("origem") === "painel";
  const voltarParaEntrar =
    !showConfirmation &&
    !isPasswordRecovery &&
    (viewMode === "signup" || (viewMode === "forgot" && !origemPainel));
  useVoltarFechaAFolha(
    voltarParaEntrar,
    () => {
      setLoginError(null);
      setEmailNaoConfirmado(false);
      setAvisoDoLink(null);
      setViewMode("login");
    },
    true,
  );
  const [reenviandoConfirmacao, setReenviandoConfirmacao] = useState(false);
  const reenvioConfirmacaoEmCurso = useRef(false);
  // O formulário e o reenvio da recuperação usam a mesma trava por endereço.
  const [enviosRecuperacao, setEnviosRecuperacao] = useState(
    () => new Map<string, "pedido" | "reenvio">(),
  );
  const enviosRecuperacaoAtuais = useRef(enviosRecuperacao);
  const emailDaRecuperacao =
    viewMode === "reset-prompt" ? emailDaConfirmacao : email;
  const chaveDaRecuperacao = chaveDoEmail(emailDaRecuperacao);
  const enviandoRecuperacao = enviosRecuperacao.has(chaveDaRecuperacao);
  const temPedidoPendente = (envios: ReadonlyMap<string, string>) =>
    [...envios.values()].includes("pedido");
  const recuperando = viewMode === "forgot";
  const enviandoFormulario =
    isLoading ||
    (recuperando ? enviandoRecuperacao : temPedidoPendente(enviosRecuperacao));
  const marcarEnvioRecuperacao = (origem?: "pedido" | "reenvio") => {
    const envios = new Map(enviosRecuperacaoAtuais.current);
    if (origem) envios.set(chaveDaRecuperacao, origem);
    else envios.delete(chaveDaRecuperacao);
    enviosRecuperacaoAtuais.current = envios;
    setEnviosRecuperacao(envios);
  };
  const {
    espera: esperaReenvioRecuperacao,
    emEspera: emEsperaDeReenvio,
    comecarEspera: comecarEsperaDoReenvio,
  } = useEsperaDoReenvio(INTERVALO_REENVIO_RECUPERACAO_S, emailDaRecuperacao);
  const aguardandoNoFormulario = recuperando && emEsperaDeReenvio;
  const emailDoReenvio = showConfirmation ? emailDaConfirmacao : email.trim();
  const {
    espera: esperaReenvioConfirmacao,
    emEspera: emEsperaDeConfirmacao,
    comecarEspera: comecarEsperaDeConfirmacao,
  } = useEsperaDoReenvio(60, emailDoReenvio);

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (telefoneEstrangeiroNaEntrada(e.target.value)) {
      setWhatsappErro(MENSAGEM_TELEFONE_ESTRANGEIRO);
      return;
    }
    setPhone(mascaraTelefoneDoCadastro(e.target.value, phone));
    if (whatsappErro) setWhatsappErro(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const envios = enviosRecuperacaoAtuais.current;
    if (
      envioEmCurso.current ||
      (recuperando
        ? emEsperaDeReenvio || envios.has(chaveDaRecuperacao)
        : temPedidoPendente(envios))
    ) {
      return;
    }
    const emailEnviado = email.trim();
    const fluxoEnviado = fluxoDaTela.current;
    setLoginError(null);
    setEmailNaoConfirmado(false);
    setAvisoDoLink(null);

    // Auditoria do Payload
    if (viewMode === "login") {
      if (!email.trim() || !password.trim()) {
        setLoginError("Por favor, preencha todos os campos.");
        return;
      }
    }

    if (recuperando) marcarEnvioRecuperacao("pedido");
    else {
      envioEmCurso.current = true;
      setIsLoading(true);
    }

    // A resposta do login pode chegar depois de a pessoa trocar para Cadastro ou
    // "Esqueceu?" (internet lenta). Fora do fluxo de origem a faixa vermelha de
    // "entrar" não pode acender sobre a tela errada: vira só um aviso (toast),
    // como o cadastro e a recuperação já fazem.
    const mostrarErroDeEntrar = (mensagem: string) => {
      if (fluxoDaTela.current === fluxoEnviado) {
        setLoginError(mensagem);
      } else {
        toast.error(`Sua tentativa de entrar não deu certo. ${mensagem}`);
      }
    };

    try {
      if (viewMode === "login") {
        // A1-fix3 (R1) — `audience` é OBRIGATÓRIO em `login` (AuthContext):
        // esta é a tela do CLIENTE, então "customer" explícito, nunca um
        // default silencioso (ver comentário de `MENSAGEM_ERRO_LOGIN_GENERICA`
        // em `@/lib/mensagens-auth.ts` para o porquê — não mais em
        // AuthContext.tsx, A1-fix4 moveu a constante).
        const { success, error, message } = await login(
          email.trim(),
          password,
          "customer",
        );
        if (success) {
          // TODO: convite pós-login para cadastrar digital ou rosto neste
          // aparelho quando entrou por senha/Google (entrega futura).
          toast.success("Acesso concedido. Bem-vindo!");
          restaurarDestinoGoogle?.();
          if (onSuccess) onSuccess();
          else onNavigate("profile");
        } else if (!error && message) {
          // Sem `error`, o AuthContext já devolveu a frase pronta: prazo
          // local esgotado ou exceção sem uma causa que a tela possa traduzir.
          mostrarErroDeEntrar(message);
        } else if (error) {
          // Tratamento de Erro - Localização de mensagens do Supabase
          let message = mensagemComDicaGoogle(MENSAGEM_ERRO_LOGIN_GENERICA);

          // #200 — o Supabase Auth devolve HTTP 400 tanto para "Invalid
          // login credentials" quanto para "Email not confirmed" (registro
          // oficial de códigos de erro do Supabase Auth:
          // https://supabase.com/docs/guides/auth/debugging/error-codes).
          // Por isso "e-mail não confirmado" tem que ser checado ANTES da
          // condição genérica de 400 — checar depois nunca é alcançado,
          // porque o 400 genérico já capturou os dois casos. `error.code`
          // é o campo estável da API (AuthApiError expõe `code` e
          // `status`); a mensagem entra como reserva para clientes antigos
          // que não populam `code`.
          //
          // Isto NÃO reabre a enumeração de e-mail que a #120 fechou no
          // fluxo de "Esqueci a senha": no código-fonte do GoTrue
          // (internal/api/token.go, ResourceOwnerPasswordGrant) a checagem
          // de confirmação só roda DEPOIS de `user.Authenticate(...)`
          // validar a senha. Ou seja, `email_not_confirmed` só volta para
          // quem já acertou a senha — quem não sabe a senha continua vendo
          // "credenciais inválidas" de qualquer forma.
          if (
            error.code === "email_not_confirmed" ||
            error.message?.includes("Email not confirmed")
          ) {
            // O "não confirmado" é da conta que PEDIU o login. Se a pessoa
            // corrigiu o campo enquanto esperava, o aviso e o botão de reenvio
            // (que manda para o que está no campo) cairiam em outro e-mail.
            if (
              emailAtual.current.trim().toLowerCase() !==
              emailEnviado.toLowerCase()
            ) {
              return;
            }
            message =
              "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada e a pasta de spam.";
            // #200 — este é o único ramo em que a conta comprovadamente
            // existe e só falta confirmar: o botão de reenvio (abaixo, no
            // JSX) só aparece quando esta flag está ligada.
            setEmailNaoConfirmado(true);
          } else if (
            error.code === "user_banned" ||
            error.message?.includes("User is banned")
          ) {
            // A1-fix3 (achado BLOQUEANTE) — PRECISA vir antes do `else if
            // (error.status === 400 ...)` abaixo. Conferido na FONTE do
            // GoTrue (github.com/supabase/auth, internal/api/token.go,
            // ResourceOwnerPasswordGrant): `user.IsBanned()` devolve
            // `apierrors.NewBadRequestError(ErrorCodeUserBanned, "User is
            // banned")`, e `NewBadRequestError` é HTTP 400 (não 403 — a
            // versão anterior deste comentário estava errada; conferido em
            // quatro versões do GoTrue: master, v2.170.0, v2.158.0,
            // v2.99.0). Sem este ramo explícito, `error.status === 400`
            // capturava `user_banned` como se fosse credencial errada: a
            // pessoa com a SENHA CERTA lia "E-mail ou senha incorretos"
            // para sempre.
            //
            // A1-fix5 — ressalva: "400, não 403" vale só no password grant
            // (este caminho). `user_banned` É 403 em OUTROS endpoints do
            // GoTrue (internal/api/auth.go:38, internal/api/verify.go:670,727,
            // via `NewForbiddenError`). E uma nuance que falta acima: no
            // `token.go`, `IsBanned()` é checado ANTES de `Authenticate()` —
            // então uma conta banida devolve `user_banned` com a senha CERTA
            // OU ERRADA, não só com a certa.
            //
            // A mensagem fica a genérica (`message` já é
            // `MENSAGEM_ERRO_LOGIN_GENERICA` acima) por decisão — não uma
            // frase própria "sua conta está banida". Isso não é "não
            // enumerar por elegância": o GoTrue já devolve `code:
            // "user_banned"` no CORPO da resposta, visível nas ferramentas
            // do navegador — a fronteira do vazamento é a API, não a tela,
            // e ela já está aberta. Mandar para a genérica aqui não fecha
            // enumeração nenhuma (quem sonda de fora já sabe pelo corpo da
            // resposta); só evita inventar/confirmar uma frase que a UI não
            // tem como verificar por conta própria.
          } else if (
            error.status === 400 ||
            error.message?.includes("Invalid login credentials")
          ) {
            message = mensagemComDicaGoogle(MENSAGEM_CREDENCIAIS_CLIENTE);
          } else if (error.status === 429) {
            message = "Muitas tentativas. Tente novamente em alguns minutos.";
          }
          // Não existe mais um `else if (error.message) { message =
          // error.message; }` aqui de propósito. Esse ramo pegava QUALQUER
          // outra causa — provedor de e-mail desativado (`code
          // "email_provider_disabled"`, HTTP 422 — conferido na fonte:
          // `apierrors.NewUnprocessableEntityError`), erro 500 do servidor,
          // exceção interna do GoTrue — e jogava a frase crua, em inglês, na
          // tela de quem está tentando entrar na loja. `user_banned` tem
          // ramo PRÓPRIO acima (não cai mais aqui). O que sobra é uma
          // família heterogênea sem sinal estável para diferenciar (ver
          // AuthApiError / AuthRetryableFetchError / AuthUnknownError em
          // node_modules/@supabase/auth-js/dist/module/lib/errors.d.ts): não
          // existe UMA frase específica que sirva para todas, então a
          // tradução certa é deixar `message` na genérica já atribuída acima
          // (`MENSAGEM_ERRO_LOGIN_GENERICA`, importada de
          // `@/lib/mensagens-auth.ts`, linha 6 deste arquivo — não mais de
          // AuthContext.tsx, A1-fix4 moveu a constante) —
          // mesma constante que `AuthContext.login` devolve em `message` para o
          // mesmo caso, para que a pessoa nunca leia duas frases diferentes
          // para o mesmo erro).

          mostrarErroDeEntrar(message);
        }
      } else if (viewMode === "signup") {
        if (
          !nomeTemConteudoVisivel(fullName) ||
          !phone.trim() ||
          !email.trim() ||
          !password.trim()
        ) {
          if (!nomeTemConteudoVisivel(fullName)) {
            setNomeErro(true);
            document.getElementById("fullName")?.focus();
          }
          toast.error("Preencha todos os campos para o cadastro.");
          setIsLoading(false);
          return;
        }
        // WhatsApp precisa ser um CELULAR completo (DDD + 9 + 8 dígitos), a
        // mesma régua e a mesma frase do checkout e do perfil. Antes o
        // cadastro aceitava fixo de 10 dígitos e a conta nascia com um número
        // que o Finalizar da compra recusava.
        // O GoTrue exige 8 (a mesma regra da troca de senha, abaixo). Sem esta
        // conferência a pessoa enviava "123456", lia "Senha muito fraca" sem
        // saber o mínimo e repetia com outra de 6.
        // CPF vazio = cadastro normal (opcional). Preenchido e inválido:
        // erro NO CAMPO e não envia — mesmo padrão do campo de CPF do
        // checkout.
        //
        // As três conferências rodam juntas para marcar TODO campo errado de
        // uma vez; o aviso (toast) e o foco vão para o primeiro na ordem da
        // tela (WhatsApp, CPF, senha). Só o toast do CPF não existe: o campo
        // já tem a mensagem dele.
        const mensagemWhatsapp = celularBrasileiroCompleto(phone)
          ? null
          : mensagemDeWhatsappIncompleto(phone);
        const cpfInvalido = Boolean(cpf.trim()) && !cpfValido(cpf);
        // O servidor também recusa senha com mais de 72 BYTES (acento conta 2):
        // a tela confere o teto antes de enviar, com a mesma régua de bytes.
        const senhaRecusada =
          password.length < 8 || senhaPassaDoTetoDoServidor(password);
        if (mensagemWhatsapp !== null || cpfInvalido || senhaRecusada) {
          setWhatsappErro(mensagemWhatsapp);
          setCpfErro(cpfInvalido);
          setSenhaErro(senhaRecusada);
          if (mensagemWhatsapp !== null) {
            toast.error(mensagemWhatsapp);
            document.getElementById("phone")?.focus();
          } else if (cpfInvalido) {
            document.getElementById("cpf")?.focus();
          } else {
            toast.error(mensagemDaSenhaRecusada(password));
            document.getElementById("password")?.focus();
          }
          setIsLoading(false);
          return;
        }
        setWhatsappErro(null);
        setCpfErro(false);
        setSenhaErro(false);
        const success = await signUp(
          emailEnviado,
          password,
          fullName.trim(),
          phone.trim(),
          cpf.trim() ? cpf : undefined,
        );
        if (success) {
          comecarEsperaDeConfirmacao(emailEnviado);
          if (fluxoDaTela.current === fluxoEnviado) {
            setEmailDaConfirmacao(emailEnviado);
            setShowConfirmation(true);
          } else {
            toast.success(
              `Se ${emailEnviado} ainda não tinha conta, enviamos um link de confirmação. Se já tem conta, entre ou recupere sua senha.`,
            );
          }
        }
      } else if (viewMode === "forgot") {
        if (!email.trim()) {
          toast.error("Informe seu e-mail para recuperação.");
          return;
        }
        // #120 — o resultado de `resetPassword` não distingue mais e-mail
        // cadastrado de não cadastrado (é assim que a enumeração se fecha):
        // só resta o caminho de sucesso, que sempre leva à mesma tela de
        // confirmação, e o de erro genuíno (rede, rate limit).
        const res = await resetPassword(emailEnviado);
        if (res.success) {
          const aindaNoMesmoEmail =
            fluxoDaTela.current === fluxoEnviado &&
            chaveDoEmail(emailAtual.current) === chaveDaRecuperacao;
          // Com o campo já em outro e-mail a tela não troca: o aviso diz
          // para qual endereço o link foi, senão a pessoa não saberia.
          toast.success(
            aindaNoMesmoEmail
              ? res.message
              : `Se ${emailEnviado} estiver cadastrado, enviamos um link de recuperação.`,
          );
          comecarEsperaDoReenvio(emailEnviado);
          if (aindaNoMesmoEmail) {
            setEmailDaConfirmacao(emailEnviado);
            setViewMode("reset-prompt");
          }
        } else {
          toast.error(res.message || "Erro ao solicitar link de recuperação.");
        }
      } else if (viewMode === "new-password") {
        if (aguardandoValidacaoDoLink) {
          setIsLoading(false);
          return;
        }
        // O GoTrue exige 8 (medido na auditoria de 20/08: senha de 7 volta
        // "at least 8 characters"). A tela precisa cobrar a MESMA regra que
        // o servidor, senão o cliente confia no app e leva recusa em inglês.
        // E recusa mais de 72 BYTES (acento conta 2): mesma conferência do
        // cadastro, antes de enviar.
        if (
          !password.trim() ||
          password.length < 8 ||
          senhaPassaDoTetoDoServidor(password)
        ) {
          setNovaSenhaErro(true);
          document.getElementById("password")?.focus();
          toast.error(mensagemDaSenhaRecusada(password));
          setIsLoading(false);
          return;
        }
        // eslint-disable-next-line security/detect-possible-timing-attacks -- as duas são o que a própria pessoa digitou, não é segredo comparado no servidor
        if (password !== confirmaSenha) {
          setConfirmacaoErro(true);
          document.getElementById("password-confirmacao")?.focus();
          toast.error("As senhas não são iguais.");
          setIsLoading(false);
          return;
        }
        onPasswordRecoveryPendingChange?.(true);
        try {
          const success = await updatePassword(password);
          if (success) {
            if (onSuccess) onSuccess("recuperacao");
            else onNavigate("profile");
          }
        } finally {
          onPasswordRecoveryPendingChange?.(false);
        }
      }
    } catch (err) {
      console.error(err);
      const erroInesperado =
        viewMode === "login"
          ? MENSAGEM_ERRO_LOGIN_GENERICA
          : "Ocorreu um erro inesperado na autenticação.";
      // A faixa vermelha é da tela de entrar; nos outros modos (ou depois de
      // trocar de tela) o aviso vai pelo toast, para não sumir nem pousar errado.
      if (viewMode === "login" && fluxoDaTela.current === fluxoEnviado) {
        setLoginError(erroInesperado);
      } else {
        toast.error(erroInesperado);
      }
    } finally {
      if (recuperando) marcarEnvioRecuperacao();
      else {
        envioEmCurso.current = false;
        setIsLoading(false);
      }
    }
  };

  // #208 — login e confirmação compartilham estado e trava síncrona:
  // dois cliques antes do próximo render também geram só um envio.
  // AuthContext já mostra o toast no caminho normal. Na rejeição, mantém
  // o banner do login e usa toast na confirmação, que não tem esse banner.
  const handleResendConfirmation = async () => {
    if (reenvioConfirmacaoEmCurso.current || emEsperaDeConfirmacao) {
      return;
    }
    reenvioConfirmacaoEmCurso.current = true;
    setReenviandoConfirmacao(true);
    const fluxoEnviado = fluxoDaTela.current;
    try {
      await resendConfirmationEmail(emailDoReenvio);
    } catch (err) {
      console.error(err);
      const message =
        "Não foi possível reenviar o e-mail de confirmação. Tente novamente.";
      // A faixa é da tela de entrar: se a pessoa já trocou de tela, vai por toast.
      if (showConfirmation || fluxoDaTela.current !== fluxoEnviado) {
        toast.error(message);
      } else setLoginError(message);
    } finally {
      comecarEsperaDeConfirmacao(emailDoReenvio);
      reenvioConfirmacaoEmCurso.current = false;
      setReenviandoConfirmacao(false);
    }
  };

  // Reenvia o link de recuperação para o e-mail mostrado na tela. A resposta
  // é a mesma exista ou não a conta (#120), então o aviso é condicional. Dá
  // certo ou errado, o botão espera o intervalo: não convida a martelar.
  const handleResendRecuperacao = async () => {
    if (
      enviosRecuperacaoAtuais.current.has(chaveDaRecuperacao) ||
      emEsperaDeReenvio
    ) {
      return;
    }
    marcarEnvioRecuperacao("reenvio");
    const falhaGenerica =
      "Não foi possível reenviar o link agora. Tente novamente em instantes.";
    try {
      const res = await resetPassword(emailDaConfirmacao);
      if (res.success) {
        toast.success(
          res.message ||
            "Se este e-mail estiver cadastrado, enviamos um novo link.",
        );
      } else {
        toast.error(res.message || falhaGenerica);
      }
    } catch (err) {
      console.error(err);
      toast.error(falhaGenerica);
    } finally {
      comecarEsperaDoReenvio(emailDaConfirmacao);
      marcarEnvioRecuperacao();
    }
  };

  if (showConfirmation) {
    return (
      <div
        data-acesso-desktop="cliente"
        data-acesso-estado="confirmacao"
        className="pb-customer relative flex min-h-full w-full flex-shrink-0 flex-col items-center justify-center overflow-hidden overflow-clip bg-white p-6"
      >
        {/* Decorative Elements */}
        <div className="absolute right-0 top-0 size-96 -translate-y-1/2 translate-x-1/2 rounded-full bg-zinc-100/10 blur-[100px]" />
        <div className="absolute bottom-0 left-0 size-96 -translate-x-1/2 translate-y-1/2 rounded-full bg-zinc-200/20 blur-[100px]" />

        <motion.div
          initial={reduzirMovimento ? false : "hidden"}
          animate="visible"
          variants={reduzirMovimento ? {} : containerVariants}
          data-acesso-quadro=""
          className="z-10 w-full max-w-md"
        >
          {contextoDesktop}
          <div
            data-acesso-mensagem=""
            className="flex flex-col items-center rounded-[2.5rem] border border-zinc-100 bg-white p-8 text-center shadow-[0_32px_64px_-16px_rgba(0,0,0,0.08)] sm:rounded-[3rem] sm:p-10"
          >
            <motion.div
              variants={reduzirMovimento ? {} : itemVariants}
              className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-amber-50 italic ring-1 ring-amber-100 sm:mb-8 sm:size-20 sm:rounded-[2rem]"
            >
              <Mail className="size-6 text-amber-600 sm:size-8" />
            </motion.div>

            <motion.h1
              variants={reduzirMovimento ? {} : itemVariants}
              className="mb-3 text-2xl font-black tracking-tighter text-zinc-900 sm:mb-4 sm:text-3xl"
            >
              Verifique seu e-mail
            </motion.h1>

            <motion.p
              variants={reduzirMovimento ? {} : itemVariants}
              className="mx-auto mb-8 max-w-[240px] text-xs font-medium leading-relaxed text-zinc-500 sm:mb-10 sm:max-w-none sm:text-sm"
            >
              {/* O servidor responde SUCESSO sem mandar e-mail quando o endereço
              já tem conta confirmada (quem já é cliente e clicou em
              "Cadastro" no checkout ficava esperando para sempre). O texto
              fala dos DOIS casos e é o mesmo para qualquer endereço — não
              revela se há conta (a #120 fechou esse vazamento). */}
              Se este e-mail ainda não tinha conta, enviamos um link de
              confirmação para:
              <br />
              <span className="font-bold text-zinc-900">
                {emailDaConfirmacao}
              </span>
              <br />
              <br />O endereço acima está errado? Toque em "Retornar ao Login",
              abra o cadastro novamente e corrija o e-mail.
              <br />
              <br />
              Se você recebeu o e-mail, use o link do e-mail mais recente: só o
              último vale. Depois de confirmar seu e-mail, volte para a aba ou
              para o app em que estava; se estava comprando, continue a compra
              por lá. Se ainda aparecer esta tela, toque em "Retornar ao Login"
              e entre com o e-mail e a senha do cadastro.
              <br />
              <br />
              Se você já tem conta, não precisa esperar: toque em "Retornar ao
              Login" e entre. Se não lembra a senha, use "Esqueceu?".
              <br />
              <br />
              Não achou o e-mail? Olhe também a pasta de spam ou lixo
              eletrônico.
            </motion.p>

            <motion.div
              variants={reduzirMovimento ? {} : itemVariants}
              className="w-full space-y-3 sm:space-y-4"
            >
              <Button
                onClick={() => {
                  setViewMode("login");
                  setShowConfirmation(false);
                  setIsPasswordRecovery(false);
                }}
                className="relative h-14 w-full rounded-2xl bg-zinc-900 text-[10px] font-black uppercase tracking-[0.2em] text-white shadow-xl shadow-zinc-200 transition-all hover:bg-black active:scale-95 sm:h-16 sm:rounded-3xl sm:text-xs"
              >
                Retornar ao Login
              </Button>

              <p className="text-xs font-black uppercase tracking-widest text-zinc-600">
                Não recebeu?{" "}
                <button
                  type="button"
                  onClick={handleResendConfirmation}
                  disabled={reenviandoConfirmacao || emEsperaDeConfirmacao}
                  className="relative text-amber-800 after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:underline"
                >
                  {reenviandoConfirmacao
                    ? "Reenviando..."
                    : emEsperaDeConfirmacao
                      ? `Reenviar em ${esperaReenvioConfirmacao}s`
                      : "Reenviar link"}
                </button>
              </p>
            </motion.div>
          </div>

          <motion.div
            variants={reduzirMovimento ? {} : itemVariants}
            data-acesso-rodape=""
            className="mt-6 flex justify-center sm:mt-8"
          >
            <button
              onClick={() => onNavigate("home")}
              className="group relative flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-zinc-600 transition-colors after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:text-zinc-900"
            >
              <ArrowLeft className="size-3 transition-transform group-hover:-translate-x-1" />
              Explorar a loja
            </button>
          </motion.div>
        </motion.div>
      </div>
    );
  }

  if (viewMode === "reset-prompt") {
    return (
      <div
        data-acesso-desktop="cliente"
        data-acesso-estado="link-recuperacao"
        className="pb-customer relative flex min-h-full w-full flex-shrink-0 flex-col items-center justify-center overflow-hidden overflow-clip bg-white p-6"
      >
        {/* Decorative Elements */}
        <div className="absolute right-0 top-0 size-96 -translate-y-1/2 translate-x-1/2 rounded-full bg-zinc-100/10 blur-[100px]" />
        <div className="absolute bottom-0 left-0 size-96 -translate-x-1/2 translate-y-1/2 rounded-full bg-zinc-200/20 blur-[100px]" />

        <motion.div
          initial={reduzirMovimento ? false : "hidden"}
          animate="visible"
          variants={reduzirMovimento ? {} : containerVariants}
          data-acesso-quadro=""
          className="z-10 w-full max-w-md"
        >
          {contextoDesktop}
          <div
            data-acesso-mensagem=""
            className="flex flex-col items-center rounded-[2.5rem] border border-zinc-100 bg-white p-8 text-center shadow-[0_32px_64px_-16px_rgba(0,0,0,0.08)] sm:rounded-[3rem] sm:p-10"
          >
            <motion.div
              variants={reduzirMovimento ? {} : itemVariants}
              className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-amber-50 italic ring-1 ring-amber-100 sm:mb-8 sm:size-20 sm:rounded-[2rem]"
            >
              <Mail className="size-6 text-amber-600 sm:size-8" />
            </motion.div>

            <motion.h1
              variants={reduzirMovimento ? {} : itemVariants}
              className="mb-3 text-2xl font-black tracking-tighter text-zinc-900 sm:mb-4 sm:text-3xl"
            >
              Verifique seu e-mail
            </motion.h1>

            <motion.p
              variants={reduzirMovimento ? {} : itemVariants}
              className="mx-auto mb-8 max-w-[240px] text-xs font-medium leading-relaxed text-zinc-500 sm:mb-10 sm:max-w-none sm:text-sm"
            >
              {/* Revisão de contexto limpo do diff (achado 5) — "E-mail
              enviado!" afirmava um envio que pode não ter acontecido (o
              Supabase Auth responde a mesma coisa exista ou não a conta) e
              contradizia o toast desta MESMA ação, que já é condicional ("Se
              este e-mail estiver cadastrado..."). O endereço continua
              visível: ajuda quem digitou errado a perceber. */}
              Se este e-mail estiver cadastrado, enviamos um link de recuperação
              para:
              <br />
              <span className="font-bold text-zinc-900">
                {emailDaConfirmacao}
              </span>
              <br />
              <br />
              Se você recebeu o e-mail, clique no link para definir sua nova
              senha. Se não chegou, confira também a caixa de spam ou lixo
              eletrônico. Se pedir de novo, use só o e-mail mais recente: os
              anteriores deixam de valer.
            </motion.p>

            <motion.div
              variants={reduzirMovimento ? {} : itemVariants}
              className="w-full space-y-3 sm:space-y-4"
            >
              <Button
                onClick={voltarDaRecuperacao}
                className="h-14 w-full rounded-2xl bg-zinc-900 text-[10px] font-black uppercase tracking-[0.2em] text-white shadow-xl shadow-zinc-200 transition-all hover:bg-black active:scale-95 sm:h-16 sm:rounded-3xl sm:text-xs"
              >
                Voltar para o Login
              </Button>

              <p className="text-xs font-black uppercase tracking-widest text-zinc-600">
                Não recebeu?{" "}
                <button
                  type="button"
                  onClick={handleResendRecuperacao}
                  disabled={enviandoRecuperacao || emEsperaDeReenvio}
                  className="relative text-amber-800 after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:underline disabled:no-underline disabled:opacity-60"
                >
                  {enviandoRecuperacao ? "Reenviando..." : "Reenviar link"}
                </button>
              </p>
              {emEsperaDeReenvio && !enviandoRecuperacao && (
                <p className="text-[10px] font-bold text-zinc-500">
                  Dá para pedir outro link em {esperaReenvioRecuperacao} s.
                </p>
              )}

              <p className="text-xs font-black uppercase tracking-widest text-zinc-600">
                E-mail errado?{" "}
                <button
                  type="button"
                  onClick={() => setViewMode("forgot")}
                  className="relative text-amber-800 after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:underline"
                >
                  Corrigir e-mail
                </button>
              </p>
            </motion.div>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div
      data-acesso-desktop="cliente"
      data-acesso-estado={viewMode}
      className="pb-customer relative flex min-h-full w-full flex-shrink-0 flex-col items-center overflow-hidden overflow-clip bg-white p-6 sm:pb-8"
    >
      {/* Immersive Ambient Background - Enhanced for screen filling */}
      <div className="pointer-events-none absolute right-[-10%] top-[-20%] h-[800px] w-[800px] rounded-full bg-zinc-100/30 blur-[140px]" />
      <div className="pointer-events-none absolute bottom-[-10%] left-[-20%] h-[1000px] w-[1000px] rounded-full bg-zinc-200/20 blur-[180px]" />
      <div className="pointer-events-none absolute left-[-10%] top-[20%] h-[600px] w-[600px] rounded-full bg-zinc-100/10 blur-[120px]" />
      <div className="pointer-events-none absolute bottom-[-20%] right-[-15%] h-[700px] w-[700px] rounded-full bg-zinc-100/20 blur-[150px]" />

      <motion.div
        initial={reduzirMovimento ? false : "hidden"}
        animate="visible"
        variants={reduzirMovimento ? {} : containerVariants}
        data-acesso-quadro=""
        className="z-10 flex w-full max-w-[440px] flex-1 flex-col justify-between"
      >
        {contextoDesktop}
        <div
          data-acesso-conteudo=""
          className="flex flex-1 flex-col justify-center sm:justify-start"
        >
          {/* Header Section - Spaced out on taller screens */}
          <div
            data-acesso-cabecalho=""
            className="mb-4 flex flex-col items-center text-center sm:mb-10"
          >
            <motion.div
              variants={reduzirMovimento ? {} : itemVariants}
              className="mb-2 flex size-10 items-center justify-center rounded-xl border border-zinc-100 bg-white shadow-sm sm:mb-8 sm:size-20 sm:rounded-[2rem]"
            >
              <User className="size-5 text-zinc-900 sm:size-8" />
            </motion.div>

            <motion.h1
              variants={reduzirMovimento ? {} : itemVariants}
              className="text-2xl font-black leading-none tracking-tighter text-zinc-900 sm:text-5xl"
            >
              {viewMode === "login" && "Bem-vindo"}
              {viewMode === "signup" && "Criar Conta"}
              {viewMode === "forgot" && "Recuperar"}
              {viewMode === "new-password" && "Nova Senha"}
            </motion.h1>
            <motion.p
              variants={reduzirMovimento ? {} : itemVariants}
              className="mt-2 max-w-[280px] px-4 text-xs font-bold uppercase tracking-widest text-zinc-600 dark:text-zinc-400 sm:mt-4 sm:max-w-none sm:text-sm"
            >
              {viewMode === "login" && subtituloBoasVindas(config.storeName)}
              {viewMode === "signup" && "Crie sua conta e comece a comprar."}
              {viewMode === "forgot" &&
                "Insira seu e-mail para receber o link de recuperação."}
              {viewMode === "new-password" &&
                (recuperacaoValidando
                  ? "Validando seu link de recuperação…"
                  : recuperacaoComErroDeRede
                    ? "Não foi possível validar o link agora."
                    : "Escolha uma nova senha segura para sua conta.")}
            </motion.p>
          </div>

          {/* Login Card */}
          <div
            data-acesso-formulario=""
            className="relative overflow-hidden rounded-[2.5rem] border border-white/50 bg-white p-6 shadow-[0_32px_64px_-16px_rgba(0,0,0,0.06)] sm:rounded-[3rem] sm:p-10"
          >
            <div
              data-acesso-efeito=""
              className="pointer-events-none absolute right-0 top-0 -translate-y-4 translate-x-4 transform p-8 opacity-[0.03]"
            >
              <Sparkles className="size-32 text-zinc-900" />
            </div>

            {(viewMode === "login" || viewMode === "signup") && (
              <>
                {(erroGoogle || mensagemRetornoGoogle) && (
                  <p role="status" className="mb-4 text-sm text-zinc-700">
                    {erroGoogle || mensagemRetornoGoogle}
                  </p>
                )}
                {navegadorInterno && googleLigado && (
                  <p className="mb-4 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    Criou sua conta com o Google? Este navegador não permite
                    entrar com o Google. Toque nos três pontinhos e escolha
                    “Abrir no navegador” (Chrome ou Safari) para entrar com o
                    Google. Ou entre com e-mail e senha.
                  </p>
                )}
                {viewMode === "login" && passkeyLigado && (
                  <>
                    <div className="mb-3">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={entrandoPasskey}
                        onClick={handleEntrarComPasskey}
                        data-acesso-passkey=""
                        className="h-14 w-full gap-3 rounded-2xl border-solid border-zinc-300 bg-white font-bold text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900"
                      >
                        {entrandoPasskey ? (
                          <Loader2
                            aria-hidden="true"
                            className="size-5 animate-spin"
                          />
                        ) : (
                          <Fingerprint aria-hidden="true" className="size-5" />
                        )}
                        {entrandoPasskey
                          ? "Verificando digital ou rosto…"
                          : "Entrar com digital ou rosto"}
                      </Button>
                      {erroPasskey && (
                        <p role="alert" className="mt-2 text-sm text-zinc-700">
                          {erroPasskey}
                        </p>
                      )}
                    </div>
                    {!mostrarBotaoGoogle && (
                      <div className="my-4 flex items-center gap-3 text-sm text-zinc-500">
                        <span className="h-px flex-1 bg-zinc-200" />
                        ou
                        <span className="h-px flex-1 bg-zinc-200" />
                      </div>
                    )}
                  </>
                )}
                {mostrarBotaoGoogle && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={entrandoGoogle || enviandoFormulario}
                      onClick={entrarComGoogle}
                      data-acesso-google=""
                      className="h-14 w-full gap-3 rounded-2xl border-zinc-300 bg-white font-bold text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        className="size-5"
                      >
                        <path
                          fill="#4285F4"
                          d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.36Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.59A10 10 0 0 0 12 22Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M6.41 13.92a6 6 0 0 1 0-3.84V7.49H3.06a10 10 0 0 0 0 9.02l3.35-2.59Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.96c1.47 0 2.79.51 3.82 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.94 5.49l3.35 2.59C7.2 7.72 9.4 5.96 12 5.96Z"
                        />
                      </svg>
                      {entrandoGoogle
                        ? "Abrindo Google…"
                        : "Continuar com Google"}
                    </Button>
                    <div
                      data-acesso-divisor=""
                      className="my-4 flex items-center gap-3 text-sm text-zinc-500"
                    >
                      <span className="h-px flex-1 bg-zinc-200" />
                      ou
                      <span className="h-px flex-1 bg-zinc-200" />
                    </div>
                  </>
                )}
              </>
            )}
            {recuperacaoValidando ? (
              <div
                role="status"
                className="flex flex-col items-center justify-center space-y-4 py-8 text-center"
              >
                <Loader2
                  aria-hidden="true"
                  className="size-8 animate-spin text-zinc-900"
                />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-zinc-900">
                    Confirmando seu link de recuperação…
                  </p>
                  <p className="text-xs text-zinc-600">
                    Isso pode levar alguns segundos se a conexão estiver lenta.
                  </p>
                </div>
              </div>
            ) : recuperacaoComErroDeRede ? (
              <div role="alert" className="space-y-4 py-4 text-center">
                <p className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  Não foi possível validar seu link agora por instabilidade na
                  conexão. Verifique sua internet e tente novamente.
                </p>
                <Button
                  type="button"
                  onClick={() => {
                    void tentarValidarLinkDeRecuperacao?.();
                  }}
                  className="h-14 w-full rounded-2xl bg-zinc-900 text-xs font-black uppercase tracking-[0.2em] text-white hover:bg-zinc-800"
                >
                  TENTAR NOVAMENTE
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setAvisoDoLink(null);
                    setViewMode("forgot");
                    setIsPasswordRecovery(false);
                  }}
                  className="text-xs font-bold uppercase tracking-wider text-zinc-600 underline hover:text-zinc-900"
                >
                  Pedir um novo link
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleSubmit}
                action="#"
                className="space-y-4 sm:space-y-6"
              >
                {viewMode === "signup" && (
                  <>
                    <motion.div
                      initial={reduzirMovimento ? false : "hidden"}
                      animate="visible"
                      variants={reduzirMovimento ? {} : itemVariants}
                      className="space-y-2"
                    >
                      <label
                        htmlFor="fullName"
                        className="ml-1 block text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600"
                      >
                        NOME COMPLETO
                      </label>
                      <div className="group/field relative">
                        <User className="absolute left-5 top-1/2 size-4 -translate-y-1/2 text-zinc-300 transition-colors group-focus-within/field:text-zinc-900" />
                        <Input
                          id="fullName"
                          name="fullName"
                          type="text"
                          autoComplete="name"
                          maxLength={120}
                          placeholder="Seu nome"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            if (nomeErro) setNomeErro(false);
                            if (loginError) setLoginError(null);
                          }}
                          className="h-14 rounded-2xl border-zinc-100 bg-zinc-50/50 pl-14 font-bold text-zinc-900 shadow-none transition-all placeholder:text-zinc-500 focus-visible:border-zinc-200 focus-visible:ring-1 focus-visible:ring-zinc-900/10 sm:h-16 sm:rounded-[2rem]"
                          aria-invalid={nomeErro ? true : undefined}
                          aria-describedby={
                            nomeErro ? "fullName-erro" : undefined
                          }
                          required={viewMode === "signup"}
                        />
                      </div>
                      {nomeErro && (
                        <p
                          id="fullName-erro"
                          role="alert"
                          className="ml-1 text-xs font-bold text-red-600"
                        >
                          Informe seu nome
                        </p>
                      )}
                    </motion.div>

                    <motion.div
                      initial={reduzirMovimento ? false : "hidden"}
                      animate="visible"
                      variants={reduzirMovimento ? {} : itemVariants}
                      data-acesso-campo="telefone"
                      className="space-y-2"
                    >
                      <label
                        htmlFor="phone"
                        className="ml-1 block text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600"
                      >
                        WHATSAPP
                      </label>
                      <div className="group/field relative">
                        <Smartphone className="absolute left-5 top-1/2 size-4 -translate-y-1/2 text-zinc-300 transition-colors group-focus-within/field:text-zinc-900" />
                        <Input
                          id="phone"
                          name="phone"
                          type="text"
                          inputMode="numeric"
                          autoComplete="tel"
                          placeholder="(DDD) 99999-9999"
                          value={phone}
                          onChange={(e) => {
                            handlePhoneChange(e);
                            if (loginError) setLoginError(null);
                          }}
                          aria-invalid={whatsappErro !== null}
                          aria-describedby={
                            whatsappErro !== null ? "phone-erro" : undefined
                          }
                          className="h-14 rounded-2xl border-zinc-100 bg-zinc-50/50 pl-14 font-bold text-zinc-900 shadow-none transition-all placeholder:text-zinc-500 focus-visible:border-zinc-200 focus-visible:ring-1 focus-visible:ring-zinc-900/10 sm:h-16 sm:rounded-[2rem]"
                          required={viewMode === "signup"}
                        />
                      </div>
                      {whatsappErro !== null && (
                        <p
                          id="phone-erro"
                          className="ml-1 text-xs font-bold text-red-600"
                        >
                          {whatsappErro}
                        </p>
                      )}
                    </motion.div>

                    <motion.div
                      initial={reduzirMovimento ? false : "hidden"}
                      animate="visible"
                      variants={reduzirMovimento ? {} : itemVariants}
                      data-acesso-campo="cpf"
                      className="space-y-2"
                    >
                      <label
                        htmlFor="cpf"
                        className="ml-1 block text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600"
                      >
                        CPF (OPCIONAL)
                      </label>
                      <div className="group/field relative">
                        <IdCard className="absolute left-5 top-1/2 size-4 -translate-y-1/2 text-zinc-300 transition-colors group-focus-within/field:text-zinc-900" />
                        <Input
                          id="cpf"
                          name="cpf"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="000.000.000-00"
                          value={cpf}
                          onChange={(e) => {
                            setCpf(formatarCpf(e.target.value).formatado);
                            if (cpfErro) setCpfErro(false);
                            if (loginError) setLoginError(null);
                          }}
                          aria-invalid={cpfErro}
                          aria-describedby={cpfErro ? "cpf-erro" : undefined}
                          className="h-14 rounded-2xl border-zinc-100 bg-zinc-50/50 pl-14 font-bold text-zinc-900 shadow-none transition-all placeholder:text-zinc-500 focus-visible:border-zinc-200 focus-visible:ring-1 focus-visible:ring-zinc-900/10 sm:h-16 sm:rounded-[2rem]"
                        />
                      </div>
                      {cpfErro && (
                        <p
                          id="cpf-erro"
                          className="ml-1 text-xs font-bold text-red-600"
                        >
                          CPF inválido. Confira os números ou deixe em branco.
                        </p>
                      )}
                    </motion.div>
                  </>
                )}

                {(viewMode === "login" ||
                  viewMode === "signup" ||
                  viewMode === "forgot") && (
                  <motion.div
                    initial={reduzirMovimento ? false : "hidden"}
                    animate="visible"
                    variants={reduzirMovimento ? {} : itemVariants}
                    className="space-y-2"
                  >
                    <label
                      htmlFor="email"
                      className="ml-1 text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600"
                    >
                      E-mail
                    </label>
                    <div className="group/field relative">
                      <Mail className="absolute left-5 top-1/2 size-4 -translate-y-1/2 text-zinc-300 transition-colors group-focus-within/field:text-zinc-900" />
                      <Input
                        id="email"
                        name="email"
                        // type="email" não dá acesso à seleção do texto.
                        type="text"
                        inputMode="email"
                        // Espaço comum nas pontas é aceito (o envio usa trim(), como
                        // o type="email" fazia); espaço no meio continua inválido.
                        pattern={String.raw`\s*(?:${PADRAO_DO_EMAIL})\s*`}
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="seu@email.com"
                        ref={campoEmail}
                        value={email}
                        onChange={(e) => {
                          const {
                            value,
                            selectionStart,
                            selectionEnd,
                            selectionDirection,
                          } = e.currentTarget;
                          // Durante a digitação, um espaço na ponta pode virar
                          // interno na próxima tecla. Só apare texto colado.
                          const veioDeColagem =
                            "inputType" in e.nativeEvent &&
                            e.nativeEvent.inputType === "insertFromPaste";
                          const aparado = veioDeColagem
                            ? apararEmailColado(value)
                            : value;
                          if (
                            value !== aparado &&
                            selectionStart !== null &&
                            selectionEnd !== null
                          ) {
                            const removidosNoInicio =
                              value.match(ESPACOS_NO_INICIO_DO_EMAIL)?.[0]
                                .length ?? 0;
                            setSelecaoDoEmail([
                              Math.max(0, selectionStart - removidosNoInicio),
                              Math.max(0, selectionEnd - removidosNoInicio),
                              selectionDirection ?? "none",
                            ]);
                          } else {
                            setSelecaoDoEmail(null);
                          }
                          setEmail(aparado);
                          if (loginError) setLoginError(null);
                          if (emailNaoConfirmado) setEmailNaoConfirmado(false);
                        }}
                        className="h-14 rounded-2xl border-zinc-100 bg-zinc-50/50 pl-14 font-bold text-zinc-900 shadow-none transition-all placeholder:text-zinc-500 focus-visible:border-zinc-200 focus-visible:ring-1 focus-visible:ring-zinc-900/10 sm:h-16 sm:rounded-[2rem]"
                        required
                      />
                    </div>
                  </motion.div>
                )}

                {(viewMode === "login" ||
                  viewMode === "signup" ||
                  viewMode === "new-password") && (
                  <motion.div
                    initial={reduzirMovimento ? false : "hidden"}
                    animate="visible"
                    variants={reduzirMovimento ? {} : itemVariants}
                    className="space-y-2"
                  >
                    {viewMode === "new-password" && user?.email && (
                      // A tela só tem campos de senha: este campo escondido diz
                      // ao gerenciador de senhas de QUAL conta é a senha nova.
                      // É o e-mail da própria sessão de recuperação; não é
                      // lido nem enviado (o envio usa só a senha digitada).
                      <input
                        type="email"
                        name="email"
                        autoComplete="username"
                        value={user.email}
                        readOnly
                        hidden
                        tabIndex={-1}
                        aria-hidden="true"
                      />
                    )}
                    <div className="ml-1 flex items-center justify-between">
                      <label
                        htmlFor="password"
                        className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600"
                      >
                        Senha
                      </label>
                      {viewMode === "login" && (
                        <button
                          type="button"
                          onClick={() => {
                            // Mesma limpeza das outras quatro transições (e-mail,
                            // senha, toggle login/cadastro, novo submit): sem
                            // isto o banner de erro — e o botão de reenvio junto
                            // com ele — sobrevive à ida para "Recuperar senha".
                            if (loginError) setLoginError(null);
                            if (emailNaoConfirmado)
                              setEmailNaoConfirmado(false);
                            setViewMode("forgot");
                          }}
                          data-acesso-esqueci=""
                          className="relative text-[10px] font-bold uppercase tracking-widest text-zinc-700 transition-colors after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:text-zinc-900"
                        >
                          Esqueceu?
                        </button>
                      )}
                    </div>
                    <div className="group/field relative">
                      <Lock className="absolute left-5 top-1/2 size-4 -translate-y-1/2 text-zinc-300 transition-colors group-focus-within/field:text-zinc-900" />
                      <Input
                        id="password"
                        name="password"
                        aria-invalid={
                          (viewMode === "signup" && senhaErro) ||
                          (viewMode === "new-password" && novaSenhaErro)
                        }
                        aria-describedby={
                          viewMode === "signup"
                            ? senhaErro
                              ? "password-dica password-erro"
                              : "password-dica"
                            : viewMode === "new-password" && novaSenhaErro
                              ? "password-erro"
                              : undefined
                        }
                        type={showPassword ? "text" : "password"}
                        autoComplete={
                          viewMode === "login"
                            ? "current-password"
                            : "new-password"
                        }
                        // Com "Mostrar senha" o campo vira type="text" e o teclado
                        // do celular passaria a pôr maiúscula e "corrigir" a senha.
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder={
                          viewMode === "new-password"
                            ? "Nova senha"
                            : "••••••••"
                        }
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (senhaErro) setSenhaErro(false);
                          if (novaSenhaErro) setNovaSenhaErro(false);
                          if (confirmacaoErro) setConfirmacaoErro(false);
                          if (loginError) setLoginError(null);
                          if (emailNaoConfirmado) setEmailNaoConfirmado(false);
                        }}
                        className="h-14 rounded-2xl border-zinc-100 bg-zinc-50/50 px-14 font-bold text-zinc-900 shadow-none transition-all placeholder:text-zinc-500 focus-visible:border-zinc-200 focus-visible:ring-1 focus-visible:ring-zinc-900/10 sm:h-16 sm:rounded-[2rem]"
                        required
                      />
                      <button
                        type="button"
                        aria-label={
                          showPassword ? "Ocultar senha" : "Mostrar senha"
                        }
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-zinc-500 transition-colors hover:text-zinc-700"
                      >
                        {showPassword ? (
                          <EyeOff className="size-4" />
                        ) : (
                          <Eye className="size-4" />
                        )}
                      </button>
                    </div>
                    {viewMode === "new-password" && novaSenhaErro && (
                      <p
                        id="password-erro"
                        role="alert"
                        className="ml-1 text-xs font-bold text-red-600"
                      >
                        {senhaPassaDoTetoDoServidor(password)
                          ? MENSAGEM_SENHA_LONGA
                          : "A senha precisa ter pelo menos 8 caracteres"}
                      </p>
                    )}
                    {viewMode === "new-password" && (
                      <div className="space-y-2 pt-2">
                        <label
                          htmlFor="password-confirmacao"
                          className="ml-1 text-[10px] font-black uppercase tracking-[0.2em] text-zinc-600"
                        >
                          Confirmar senha
                        </label>
                        <div className="group/field relative">
                          <Lock className="absolute left-5 top-1/2 size-4 -translate-y-1/2 text-zinc-300 transition-colors group-focus-within/field:text-zinc-900" />
                          <Input
                            id="password-confirmacao"
                            name="password-confirmacao"
                            type={showPassword ? "text" : "password"}
                            autoComplete="new-password"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="Repita a nova senha"
                            value={confirmaSenha}
                            onChange={(e) => {
                              setConfirmaSenha(e.target.value);
                              if (confirmacaoErro) setConfirmacaoErro(false);
                            }}
                            aria-invalid={confirmacaoErro ? true : undefined}
                            aria-describedby={
                              confirmacaoErro
                                ? "password-confirmacao-erro"
                                : undefined
                            }
                            className="h-14 rounded-2xl border-zinc-100 bg-zinc-50/50 px-14 font-bold text-zinc-900 shadow-none transition-all placeholder:text-zinc-500 focus-visible:border-zinc-200 focus-visible:ring-1 focus-visible:ring-zinc-900/10 sm:h-16 sm:rounded-[2rem]"
                            required
                          />
                        </div>
                        {confirmacaoErro && (
                          <p
                            id="password-confirmacao-erro"
                            role="alert"
                            className="ml-1 text-xs font-bold text-red-600"
                          >
                            As senhas não conferem
                          </p>
                        )}
                      </div>
                    )}
                    {viewMode === "signup" && (
                      <p
                        id="password-dica"
                        className="ml-1 text-xs font-bold uppercase tracking-widest text-zinc-600"
                      >
                        Mínimo 8 caracteres
                      </p>
                    )}
                    {viewMode === "signup" && senhaErro && (
                      <p
                        id="password-erro"
                        className="ml-1 text-xs font-bold text-red-600"
                      >
                        {mensagemDaSenhaRecusada(password)}
                      </p>
                    )}
                  </motion.div>
                )}

                {avisoVisivel && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-center text-sm font-bold text-amber-800"
                  >
                    {avisoDoLink}
                  </div>
                )}

                {viewMode === "login" && loginError && (
                  <motion.div
                    role="alert"
                    initial={
                      reduzirMovimento ? false : { opacity: 0, height: 0 }
                    }
                    transition={reduzirMovimento ? { duration: 0 } : undefined}
                    animate={{ opacity: 1, height: "auto" }}
                    className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-center text-sm font-bold text-red-700"
                  >
                    {loginError}
                    {/* #200 — só aparece no ramo "e-mail ainda não confirmado":
                  esse é o único caso, dentro do erro de login, em que a
                  informação "esta conta existe e não está confirmada" já
                  era revelada ANTES desta mudança (oráculo pré-existente),
                  então o botão não abre um vazamento novo.

                  Cor: `text-amber-600` sobre o `bg-red-50` deste banner dava
                  2,91:1 — abaixo do 4,5:1 da WCAG AA — num texto de 10px
                  maiúsculo e espaçado. `text-red-700` sobre o mesmo fundo dá
                  5,94:1, e o sublinhado fixo (em vez de só no hover) mantém a
                  leitura de "ação" sem depender só da cor para se distinguir
                  do texto do banner ao lado. */}
                    {emailNaoConfirmado && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={handleResendConfirmation}
                          disabled={
                            reenviandoConfirmacao || emEsperaDeConfirmacao
                          }
                          className="text-red-700 underline underline-offset-2 disabled:no-underline disabled:opacity-60"
                        >
                          {reenviandoConfirmacao
                            ? "Reenviando..."
                            : emEsperaDeConfirmacao
                              ? `Reenviar em ${esperaReenvioConfirmacao}s`
                              : "Reenviar link de confirmação"}
                        </button>
                      </div>
                    )}
                  </motion.div>
                )}

                {/* Termos e Privacidade junto de quem entra ou cria conta
                  (LGPD/CDC). Só texto e links — não é caixa de marcar e não
                  trava o botão. Os links abrem uma FOLHA por cima: o que a
                  pessoa já digitou no cadastro continua no formulário. */}
                {(viewMode === "login" || viewMode === "signup") && (
                  <FraseDeAceite
                    acao={viewMode === "signup" ? "criar sua conta" : "entrar"}
                    className="mt-2 text-center"
                  />
                )}

                <motion.button
                  variants={reduzirMovimento ? {} : itemVariants}
                  whileHover={reduzirMovimento ? undefined : { scale: 1.01 }}
                  whileTap={reduzirMovimento ? undefined : { scale: 0.98 }}
                  type="submit"
                  disabled={
                    enviandoFormulario ||
                    aguardandoNoFormulario ||
                    saindoDaRecuperacao ||
                    aguardandoValidacaoDoLink
                  }
                  className="group mt-2 flex h-14 w-full items-center justify-center gap-3 rounded-2xl bg-zinc-900 text-xs font-black uppercase tracking-[0.2em] text-white shadow-lg shadow-zinc-200/50 disabled:opacity-70 sm:mt-4 sm:rounded-3xl"
                >
                  {enviandoFormulario ? (
                    <>
                      <Loader2 className="size-5 animate-spin" />
                      <span className="sr-only">
                        {viewMode === "login" && "Entrando…"}
                        {viewMode === "signup" && "Criando sua conta…"}
                        {viewMode === "forgot" && "Enviando o link…"}
                        {viewMode === "new-password" && "Atualizando a senha…"}
                      </span>
                    </>
                  ) : (
                    <>
                      {viewMode === "login" && "ENTRAR AGORA"}
                      {viewMode === "signup" && "FINALIZAR REGISTRO"}
                      {viewMode === "forgot" &&
                        (aguardandoNoFormulario
                          ? `Dá para pedir outro link em ${esperaReenvioRecuperacao} s.`
                          : "SOLICITAR LINK")}
                      {viewMode === "new-password" && "ATUALIZAR SENHA"}
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                    </>
                  )}
                </motion.button>
              </form>
            )}
          </div>

          <motion.div
            variants={reduzirMovimento ? {} : itemVariants}
            data-acesso-trocar=""
            className="mb-4 mt-6 flex flex-col items-center gap-2 sm:mb-0"
          >
            <span className="text-xs font-semibold text-zinc-600">
              {viewMode === "login"
                ? "Não possui conta?"
                : viewMode === "signup"
                  ? "Já possui conta?"
                  : "Lembrou a senha?"}
            </span>
            <button
              disabled={
                saindoDaRecuperacao ||
                (viewMode === "new-password" && isLoading)
              }
              onClick={async () => {
                if (loginError) setLoginError(null);
                if (emailNaoConfirmado) setEmailNaoConfirmado(false);
                setAvisoDoLink(null);
                if (viewMode === "new-password") {
                  if (aguardandoValidacaoDoLink) {
                    voltarDaRecuperacao();
                    setIsPasswordRecovery(false);
                    return;
                  }
                  if (envioEmCurso.current) return;
                  envioEmCurso.current = true;
                  setSaindoDaRecuperacao(true);
                  const liberarSaida = () => {
                    envioEmCurso.current = false;
                    setSaindoDaRecuperacao(false);
                  };
                  let indoParaOPainel = false;
                  try {
                    // O link já abriu a sessão. Desligar só o modo de
                    // recuperação deixaria o redirecionamento abrir o Perfil.
                    await logout();
                    if (telaMontada.current) {
                      indoParaOPainel = voltarDaRecuperacao();
                    }
                  } catch {
                    if (telaMontada.current) {
                      toast.error("Não foi possível sair. Tente de novo.");
                    }
                  } finally {
                    if (telaMontada.current) {
                      if (indoParaOPainel) {
                        const fluxoDaSaida = fluxoDaTela.current;
                        // O login do painel carrega antes de trocar de tela.
                        // Se não abrir, permite tentar de novo sem dizer que
                        // o link venceu: a pessoa saiu por escolha própria.
                        prazoDaSaida.current = setTimeout(() => {
                          prazoDaSaida.current = null;
                          if (fluxoDaTela.current === fluxoDaSaida) {
                            setViewMode("forgot");
                          }
                          liberarSaida();
                        }, PRAZO_PARA_ABRIR_LOGIN_DO_PAINEL_MS);
                      } else liberarSaida();
                    }
                  }
                  return;
                }
                if (viewMode === "forgot") {
                  voltarDaRecuperacao();
                  setIsPasswordRecovery(false);
                } else setViewMode(isLogin ? "signup" : "login");
              }}
              className="relative border-b-2 border-zinc-900/10 text-[11px] font-black uppercase tracking-widest text-zinc-900 transition-colors after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:border-zinc-900 sm:text-sm"
            >
              {viewMode === "login" ? "CADASTRO" : "Entrar"}
            </button>
          </motion.div>
        </div>

        {/* Subtle Footer to anchor the layout - Visible on all screens now */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1, duration: 1 }}
          data-acesso-rodape=""
          className="pointer-events-none mt-auto w-full py-4 text-center sm:mt-8 sm:py-4"
        >
          <p className="px-4 text-[10px] font-black uppercase tracking-[0.4em] text-zinc-300">
            {/* Sem cidade configurada, mostra só o nome, sem o "•" solto. */}
            {config.storeName?.trim() || branding.appName}
            {config.storeCity &&
              ` • ${config.storeCity}${config.storeState ? `, ${config.storeState}` : ""}`}
          </p>
        </motion.div>
      </motion.div>
    </div>
  );
}
