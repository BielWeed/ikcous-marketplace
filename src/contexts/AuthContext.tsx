import {
  esquecerDaMemoriaDoLocal,
  localStorageSeguro,
  sessionStorageSeguro,
} from "@/lib/armazenamento-seguro";
import { pedirAoSwPurgarArquivosPrivados } from "@/lib/arquivo-publico-do-storage";
import { esquecerAdiamentoDosAvisos } from "@/lib/avisos-do-aparelho";
import {
  REVIEWS_CACHE_KEY_PREFIX,
  esquecerAvaliacoesGuardadas,
  esvaziarAvaliacoesEmMemoria,
} from "@/lib/cache-de-avaliacoes";
import { esquecerPerguntasGuardadas } from "@/lib/cache-de-perguntas";
import {
  PREFIXO_DA_CHAVE_DO_PEDIDO,
  PREFIXO_DO_RECIBO_DA_COMPRA,
  chaveDoPedidoPodeFicarAoSair,
} from "@/lib/chave-do-pedido";
import {
  ehLojistaPelaMarcaDoAparelho,
  esquecerCofreDeQuemSaiu,
  haMarcaDeLojistaNoAparelho,
} from "@/lib/cofre-de-quem-saiu";
import { liberarCopiasPorProduto } from "@/lib/copias-por-produto";
import { cpfValido } from "@/lib/cpf";
import {
  gravarCpfDaConta,
  gravarPerfilDaConta,
  mensagemFalhaCpf,
} from "@/lib/cpf-da-conta";
import {
  lerPendente,
  removerPendente,
  retomarCpfPendente,
  salvarPendente,
} from "@/lib/cpf-pendente-do-cadastro";
import {
  enderecoEhDeRecuperacao,
  enderecoSemOErroDoLink,
  enderecoTrazErroDeLink,
} from "@/lib/erro-no-endereco-do-link";
import {
  MENSAGEM_CADASTRO_ENVIO_DA_LOJA_FALHOU,
  MENSAGEM_CADASTRO_LOJA_SEM_ENVIO,
  MENSAGEM_LIMITE_DE_EMAIL_DA_LOJA,
  MENSAGEM_RECUPERACAO_ENVIO_DA_LOJA_FALHOU,
  MENSAGEM_RECUPERACAO_ENVIO_DA_LOJA_FALHOU_PAINEL,
  MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO,
  MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO_PAINEL,
  MENSAGEM_REENVIO_ENVIO_DA_LOJA_FALHOU,
  MENSAGEM_REENVIO_LOJA_SEM_ENVIO,
  falhaDeEnvioDeEmail,
  semEnderecoDeEmail,
} from "@/lib/falha-de-envio-de-email";
import {
  esquecerDestinoGoogle,
  guardarDestinoGoogle,
  mensagemComCadastroPeloGoogle,
  mensagemComDicaGoogle,
  retomarDestinoGoogle,
} from "@/lib/google-login";
import {
  apagarInscricoesDosOutrosAparelhos,
  cancelarInscricaoDaConta,
  soltarInscricaoDoAparelho,
} from "@/lib/inscricao-de-push-da-conta";
import { limparTodosOsRascunhosDaDevolucao } from "@/lib/limpar-rascunhos-da-devolucao";
import { limparTodosOsRascunhosDoEndereco } from "@/lib/limpar-rascunhos-do-endereco";
import {
  type LoginAudience,
  MENSAGEM_CREDENCIAIS_CLIENTE,
  MENSAGEM_ERRO_LOGIN_GENERICA,
  MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA,
} from "@/lib/mensagens-auth";
import { anotarSessaoQueCaiu } from "@/lib/pagamento-na-tela-quando-a-sessao-cai";
import { mensagemDoErroDePasskey, passkeyAuthDe } from "@/lib/passkey-login";
import { esquecerTodosOsPedidosPendentesDoCheckout } from "@/lib/pedido-pendente-do-checkout";
import { limparPedidoSemResposta } from "@/lib/pedido-sem-resposta";
import {
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  lerRascunhoDoCheckout,
  limparRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import {
  esquecerReciboDoCheckout,
  lerReciboDoCheckout,
} from "@/lib/recibo-do-checkout";
import { esquecerRecomendacoesEmMemoria } from "@/lib/recomendacoes-em-memoria";
import {
  esquecerRecuperacao,
  garantirRecuperacao,
  iniciarRecuperacao,
  recuperacaoEmAndamento,
  vincularRecuperacao,
} from "@/lib/recuperacao-de-senha-em-andamento";
import {
  limparRetiradaDeOutraConta,
  limparRetiradaEscolhida,
} from "@/lib/retirada-escolhida";
import { apagarRetratoDoConvidado } from "@/lib/retrato-do-convidado";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { supabase } from "@/lib/supabase";
import {
  MENSAGEM_SENHA_LONGA,
  erroDeSenhaLongaDoServidor,
} from "@/lib/teto-da-senha";
import { limparCachesDeAdmin } from "@/utils/admin_cache";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import { AvisoWhatsappGoogle } from "@/views/shared/AvisoWhatsappGoogle";
import {
  isAuthApiError,
  isAuthRetryableFetchError,
} from "@supabase/supabase-js";
import type { AuthError, Session, User } from "@supabase/supabase-js";
import {
  type ReactNode,
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

export interface ResetPasswordResult {
  success: boolean;
  // #120 — "unconfirmed" e "not_found" saíram do union: eram exatamente o
  // vazamento (a UI mostrava mensagem diferente por resultado, revelando se
  // o e-mail tinha conta e se estava confirmado). Só resta "success" (a
  // MESMA resposta neutra, exista ou não a conta) e "error" (falha genuína,
  // que não pode distinguir os dois casos).
  status: "success" | "error";
  message?: string;
}

// #123 — três estados em vez de um booleano só: "unknown" separa "ainda não
// sei" de "não é admin", para o painel não expulsar ninguém enquanto a
// verificação (a RPC `is_admin`, do servidor) ainda está em voo. `isAdmin`
// continua existindo, derivado: `adminStatus === "admin"`.
export type AdminStatus = "unknown" | "admin" | "not-admin";

export type EstadoDaRecuperacao =
  | "inativa"
  | "validando"
  | "erro-rede"
  | "pronta";

// O endereço aberto é do painel? Mesmo critério de `painelSemContaPedeEntrada`
// (`admin*`, menos `admin-login`, a entrada pública), olhado no caminho:
// `/admin`, `/admin/...` e `/admin-orders`; não `/admin-login`, nem um caminho
// que só começa com as mesmas letras (`/administracao`).
function enderecoEhDoPainel(caminho: string): boolean {
  return /^\/admin(?:\/|$|-(?!login(?:\/|$)))/.test(caminho);
}

// A1-fix4 — `MENSAGEM_ERRO_LOGIN_GENERICA`, `MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA`
// e o tipo `LoginAudience` moraram aqui até este arquivo importar
// `@/lib/supabase` (que instancia um cliente Supabase real em tempo de
// import) arrastar essa dependência para todo teste que só queria ler uma
// frase de texto — via este arquivo — e estourar "Web Worker is not
// supported" no jsdom. Agora vivem em `@/lib/mensagens-auth.ts`, um módulo
// sem nenhum import de runtime; o histórico de decisão de cada frase (por
// que "fale com a loja" não serve para o lojista, por que `user_banned` é
// 400 e não 403, por que `audience` é obrigatório sem default) está lá.

// PRAZO DAS CHAMADAS DE AUTENTICAÇÃO (06/11/2026). Rede "pendurada" conecta e
// não responde: sem prazo, "Entrar", "Criar conta", "Esqueci a senha", o código
// de recuperação e "Nova senha" giravam para sempre (o botão só solta quando a
// função devolve). 15 s, o mesmo da cotação do frete: login/cadastro falam com
// o GoTrue, que numa rede lenta mas viva responde em poucos segundos.
//
// O prazo limita só a ESPERA DA TELA (`aguardarComPrazo`): o servidor pode ter
// concluído. Por isso cada frase diz o que conferir antes de repetir — e uma
// sessão que chegue depois pelo `onAuthStateChange` é aceita normalmente.
// Só o erro de prazo (`ehConsultaSemResposta`) é tratado aqui; qualquer outra
// exceção segue exatamente o caminho que já tinha.
const PRAZO_DA_AUTENTICACAO_MS = 15_000;

// PRAZO DA CERIMÔNIA DE PASSKEY (entrar e cadastrar): abre a janela nativa de
// digital/rosto do aparelho, que a pessoa pode demorar para responder — por
// isso 120 s (nunca 15 s / 20 s). Se a rede pendurar no meio, solta a tela.
const PRAZO_DA_CERIMONIA_DE_PASSKEY_MS = 120_000;

// PRAZO DE LEITURA DO PERFIL E VERIFICAÇÃO DA CONTA NO BOOT (T53-05):
// `getSession`/`get_my_complete_profile` em `fetchProfile()` e `getUser()` na
// verificação em segundo plano do boot (normal e sessão tardia). Rede
// "pendurada" (socket half-open) travava chamadores de `fetchProfile()` e
// prendia `isVerifying`/`isFirstMount` em `true`. 15 s: generoso para rede
// lenta; estouro em `getUser()` cai no `catch` preservando CONTA-02 (nunca
// desloga por lentidão ou falha de rede) e libera as travas no `finally`.
const PRAZO_LEITURA_PERFIL_E_CONTA_MS = 15_000;

const MENSAGEM_LOGIN_SEM_RESPOSTA =
  "A conexão está lenta e a entrada não foi confirmada. Tente de novo em instantes.";
const MENSAGEM_CADASTRO_SEM_RESPOSTA =
  "A conexão está lenta e o cadastro não foi confirmado. Ele pode ter sido feito: confira seu e-mail ou tente entrar antes de criar a conta de novo.";
const MENSAGEM_REENVIO_SEM_RESPOSTA =
  "A conexão está lenta e o reenvio não foi confirmado. O e-mail pode ter saído: confira a caixa de entrada e o spam antes de pedir de novo.";
const MENSAGEM_CODIGO_SEM_RESPOSTA =
  "A conexão está lenta e o código não foi confirmado. Tente de novo; se disser que o código venceu, peça outro.";
const MENSAGEM_NOVA_SENHA_SEM_RESPOSTA =
  "A conexão está lenta e a troca de senha não foi confirmada. Ela pode ter sido feita: tente entrar com a senha nova antes de repetir.";
const MENSAGEM_VALIDACAO_LINK_SEM_RESPOSTA =
  "A conexão está lenta e não foi possível validar o link agora. Tente novamente.";
const MENSAGEM_PASSKEY_ENTRAR_SEM_RESPOSTA =
  "A conexão está lenta e a entrada com digital ou rosto não foi confirmada. Tente de novo em instantes.";
const MENSAGEM_PASSKEY_CADASTRAR_SEM_RESPOSTA =
  "A conexão está lenta e o cadastro não foi confirmado. Confira a lista de aparelhos antes de tentar de novo.";

interface DadosDoLinkDeRecuperacao {
  ativo: boolean;
  temCredenciais: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  code: string | null;
  contaDoToken: string | null;
}

interface CacheAnteriorDaRecuperacao {
  userId: string;
  accessToken: string;
}

function donoDoTokenJwt(token: string): string | null {
  try {
    const partes = token.split(".");
    if (partes.length !== 3 || !partes[1]) return null;
    const base64 = partes[1].replace(/-/g, "+").replace(/_/g, "/");
    const preenchido = base64.padEnd(
      base64.length + ((4 - (base64.length % 4)) % 4),
      "=",
    );
    const payload = JSON.parse(atob(preenchido)) as { sub?: unknown };
    return typeof payload.sub === "string" && payload.sub.length > 0
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

function lerLinkDeRecuperacaoDaUrl(): DadosDoLinkDeRecuperacao {
  const vazio: DadosDoLinkDeRecuperacao = {
    ativo: false,
    temCredenciais: false,
    accessToken: null,
    refreshToken: null,
    code: null,
    contaDoToken: null,
  };
  if (typeof window === "undefined") return vazio;
  const { search, hash } = window.location;
  if (enderecoTrazErroDeLink(search, hash)) return vazio;
  if (!enderecoEhDeRecuperacao(search, hash)) return vazio;
  const query = new URLSearchParams(search);
  const hashParams = new URLSearchParams(
    hash.startsWith("#") ? hash.slice(1) : hash,
  );
  const accessToken = hashParams.get("access_token") || null;
  const refreshToken = hashParams.get("refresh_token") || null;
  const code = query.get("code") || null;
  return {
    ativo: true,
    temCredenciais: Boolean(accessToken || code),
    accessToken,
    refreshToken,
    code,
    contaDoToken: accessToken ? donoDoTokenJwt(accessToken) : null,
  };
}

function ehErroTransitorioDeRecuperacao(erro: unknown): boolean {
  if (!erro) return true;
  if (ehConsultaSemResposta(erro) || isAuthRetryableFetchError(erro)) {
    return true;
  }
  if (typeof erro === "object") {
    const registro = erro as {
      status?: unknown;
      name?: unknown;
      code?: unknown;
    };
    if (registro.name === "AuthRetryableFetchError") return true;
    if (typeof registro.status === "number") {
      if (
        registro.status === 0 ||
        registro.status === 429 ||
        registro.status >= 500
      ) {
        return true;
      }
      if (registro.status >= 400 && registro.status < 500) {
        return false;
      }
    }
    if (
      registro.code === "otp_expired" ||
      registro.code === "access_denied" ||
      registro.code === "invalid_grant" ||
      registro.code === "bad_jwt"
    ) {
      return false;
    }
  }
  return true;
}

function sessaoPertenceAoLinkDeRecuperacao(
  sessao: Session | null | undefined,
  evento: string,
  link: DadosDoLinkDeRecuperacao | null,
  cacheAnterior: CacheAnteriorDaRecuperacao | null,
): boolean {
  const uid = sessao?.user?.id;
  if (!uid) return false;
  if (evento === "TOKEN_REFRESHED") return false;

  if (link?.contaDoToken) {
    if (uid !== link.contaDoToken) return false;
    if (
      cacheAnterior &&
      cacheAnterior.userId === link.contaDoToken &&
      sessao.access_token === cacheAnterior.accessToken &&
      evento !== "PASSWORD_RECOVERY"
    ) {
      return false;
    }
    return true;
  }

  if (evento === "PASSWORD_RECOVERY") {
    return true;
  }

  if (cacheAnterior) {
    if (sessao.access_token === cacheAnterior.accessToken) return false;
    if (uid !== cacheAnterior.userId) return true;
    if (link?.accessToken && sessao.access_token === link.accessToken) {
      return true;
    }
    if (evento === "SIGNED_IN") {
      return true;
    }
    return false;
  }

  return true;
}

// Frase ÚNICA do pedido de link de recuperação que falhou (erro do servidor,
// limite de envio ou exceção): igual para qualquer endereço, sem ecoar o texto
// do servidor (#120). Cada pedido novo troca o link anterior, então quem pede de
// novo logo depois pode ter o e-mail bom na caixa de entrada: a frase manda
// conferir e usar o mais recente, em vez de parecer uma pane.
const MENSAGEM_LINK_DE_RECUPERACAO_NAO_ENVIADO =
  "Não foi possível enviar o link agora. Se você acabou de pedir um, ele já pode estar na sua caixa de entrada (confira também o spam): use o e-mail mais recente. Senão, tente novamente em instantes.";

function comPrazoDeAutenticacao<T>(
  requisicao: Promise<T>,
  mensagemSemResposta: string,
  prazoMs: number = PRAZO_DA_AUTENTICACAO_MS,
): Promise<T> {
  return aguardarComPrazo(requisicao, prazoMs, () =>
    erroDeConsultaSemResposta(mensagemSemResposta),
  );
}

// Depois de trocar a senha, as OUTRAS sessões da conta caem (02/12/2026): sem
// isto, o celular perdido ou roubado seguia logado com a sessão antiga — cancelando
// pedido e pedindo estorno — mesmo com a senha antiga já morta. `scope: 'others'`
// (@supabase/auth-js, GoTrueClient.signOut) revoga todas as sessões da conta MENOS
// esta e NÃO dispara `SIGNED_OUT` aqui; `global` e `local` tirariam ESTE aparelho,
// justamente o de quem acabou de trocar a senha. Efeito aceito: o PC do balcão
// pede login de novo.
//
// NUNCA lança e nunca devolve erro: a senha JÁ foi trocada quando isto roda, e a
// falha da derrubada (rede, prazo, resposta fora do protocolo) não pode desfazer a
// troca nem virar "erro" na tela — só fica registrada no console. Sem aviso
// na tela de propósito: este arquivo não tem aviso de "feito, mas faltou uma parte"
// para a troca de senha (só toast de sucesso ou de erro), e um erro aqui mentiria.
//
// Depois da derrubada, apaga as inscrições de PUSH da conta que não são deste
// aparelho (09/12/2026): Web Push não usa sessão, e o celular roubado com o app
// fechado seguiria mostrando nome da cliente e valor de cada pedido novo no
// bloqueio de tela. A ordem importa: com a sessão do ladrão ainda viva, o app
// aberto nele religaria o aviso logo depois de apagado. Roda MESMO se a
// derrubada falhou: o vazamento do push não depende dela, e o que falhou ali
// (rede, prazo) já foi registrado. Mesmo contrato: nunca lança, nunca trava a
// troca (prazo próprio). Efeito aceito: o PC do balcão perde o aviso até religar.
async function encerrarOutrasSessoesDaConta(
  idDaConta: string | null | undefined,
): Promise<void> {
  try {
    const { error } = await comPrazoDeAutenticacao(
      supabase.auth.signOut({ scope: "others" }),
      "Encerrar as outras sessões sem resposta no prazo.",
    );
    if (error) {
      console.error(
        "[Auth] Senha trocada, mas não foi possível encerrar as outras sessões:",
        error.message,
      );
    }
  } catch (err) {
    console.error(
      "[Auth] Senha trocada, mas não foi possível encerrar as outras sessões:",
      err instanceof Error ? err.message : err,
    );
  }
  try {
    await comPrazoDeAutenticacao(
      apagarInscricoesDosOutrosAparelhos(idDaConta),
      "Apagar os avisos dos outros aparelhos sem resposta no prazo.",
    );
  } catch (err) {
    console.warn(
      "[Auth] Senha trocada, mas não foi possível apagar os avisos dos outros aparelhos:",
      err instanceof Error ? err.message : err,
    );
  }
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  profile: any | null;
  loading: boolean;
  isAdmin: boolean;
  adminStatus: AdminStatus;
  /** Último veredito do servidor, sem esperar o próximo render. */
  contaAindaTemAcessoAdmin: (id: string) => boolean;
  loginComGoogle: () => Promise<boolean>;
  mensagemRetornoGoogle: string | null;
  restaurarDestinoGoogle: () => void;
  entrarComPasskey: () => Promise<{ ok: boolean; mensagem?: string }>;
  cadastrarPasskey: () => Promise<{ ok: boolean; mensagem?: string }>;
  login: (
    email: string,
    senha: string,
    audience: LoginAudience,
  ) => Promise<{ success: boolean; error?: AuthError; message?: string }>;
  signUp: (
    email: string,
    senha: string,
    fullName: string,
    phone: string,
    cpf?: string,
  ) => Promise<boolean>;
  resetPassword: (email: string) => Promise<ResetPasswordResult>;
  verifyRecoveryCode: (email: string, code: string) => Promise<boolean>;
  resendConfirmationEmail: (email: string) => Promise<boolean>;
  updatePassword: (newPassword: string) => Promise<boolean>;
  logout: () => Promise<void>;
  fetchProfile: (passedUser?: User | null) => Promise<boolean>;
  updateProfile: (
    updates: {
      full_name?: string | null;
      whatsapp?: string | null;
      avatar_url?: string | null;
      cover_url?: string | null;
    },
    contaEsperadaOuOpcoes?:
      | string
      | { silencioso?: boolean; contaEsperada?: string },
  ) => Promise<boolean>;
  isPasswordRecovery: boolean;
  setIsPasswordRecovery: (value: boolean) => void;
  /** Estado da validação do link de "esqueci a senha" antes de liberar a troca. */
  estadoDaRecuperacao: EstadoDaRecuperacao;
  /** Refaz a validação do link de recuperação após falha transitória de rede. */
  tentarValidarLinkDeRecuperacao: () => Promise<void>;
  /** O link de "esqueci a senha" voltou com erro (vencido ou já usado). */
  linkDeRecuperacaoVencido: boolean;
  /** A tela que mostrou o aviso avisa que já usou (a flag volta a falso). */
  limparLinkDeRecuperacaoVencido: () => void;
  /**
   * O link de CONFIRMAÇÃO DE CADASTRO voltou com erro (vencido ou já usado):
   * mesmo erro no endereço, mas sem `type=recovery`. Não é "esqueci a senha".
   */
  linkDeConfirmacaoVencido: boolean;
  /** A tela que mostrou o aviso avisa que já usou (a flag volta a falso). */
  limparLinkDeConfirmacaoVencido: () => void;
  /**
   * O servidor NÃO respondeu se a pessoa é dona do painel (estouro de tempo ou
   * rede). Não é "não é dona": `adminStatus` segue "unknown" e a tela oferece
   * `tentarVerificarAdminDeNovo` em vez de expulsar.
   */
  adminVerificacaoFalhou: boolean;
  /**
   * A checagem falhou e o servidor já tinha confirmado esta conta como dona
   * neste aparelho. Só para o Perfil explicar e oferecer "Tentar de novo": não
   * libera nada (`isAdmin` segue falso). Cliente comum nunca liga isto.
   */
  lojistaSemConfirmacao: boolean;
  /** Refaz a pergunta "é dona?" ao servidor (botão "Tentar de novo"). */
  tentarVerificarAdminDeNovo: () => void;
}

export const AuthContext = createContext<AuthContextType>(
  {} as AuthContextType,
);

// Coalescência por usuário (#121): antes disto era um semáforo GLOBAL
// (`checkingLock: Promise<void> | null`), compartilhado por qualquer
// checagem em voo — na troca de conta na mesma aba, a checagem do cliente
// novo simplesmente esperava (e descartava) a do admin antigo, sem nunca
// calcular o próprio resultado. Agora só coalesce quando o `userId` bate;
// um `userId` diferente inicia a sua própria verificação, nunca compartilha
// a promise de outro usuário.
let checkInFlight: { userId: string; promise: Promise<boolean> } | null = null;
let initPromise: Promise<any> | null = null;

// #122 — função ÚNICA de limpeza de sessão local, chamada tanto pelo
// `logout` (caminho de sucesso e o fallback de erro) quanto pelo listener de
// `SIGNED_OUT`. Antes disto a lógica estava duplicada e divergente: o
// listener removia 'app.favorites' (chave morta — zero writers no
// repositório) e nunca tocava os caches de pedidos e endereços, que guardam
// dado pessoal (histórico de pedidos; CEP, rua, número e destinatário) e
// sobreviviam ao logout indefinidamente num dispositivo compartilhado.
// Varredura por PREFIXO, de trás para a frente (o índice se desloca ao
// remover) — igual ao que o código já fazia para `ikcous_is_admin_`: um
// dispositivo compartilhado acumula cache de vários usuários, não só do que
// acabou de sair.
// L10 (12/10/2026) — os pedidos que o comprador achou por e-mail + código
// (`sessionStorage`, gravados em OrderSearch.tsx): dado dele, e a próxima
// pessoa na MESMA aba os via — `OrderDetailsView` lê essa chave até para quem
// está logado. Limpa no logout E ao entrar numa conta (o visitante sem conta
// nunca faz logout). Protegido: modo privado ou política do navegador podem
// lançar, e nem o logout nem o login podem parar aqui.
//
// NÃO resolve visitante → visitante (duas pessoas na mesma aba sem nenhuma
// conta no meio): isso pede validade do registro e é outro achado.
function esquecerRastreioDeConvidado() {
  if (typeof window === "undefined") return;
  apagarRetratoDoConvidado();
}

// O atalho "é lojista?" (`ikcous_is_admin_<uid>`) no `localStorage`. Navegador
// com "bloquear dados de sites" ou política de empresa faz o próprio ACESSO ao
// `localStorage` lançar: lido, vale "sem atalho" (a pergunta vai ao servidor,
// que continua sendo a única fonte do "sim"); gravado, o atalho só não fica.
// Nenhuma dessas falhas pode parar a checagem de lojista.
function lerAtalhoDeLojista(chave: string): string | null {
  try {
    return localStorage.getItem(chave);
  } catch {
    return null;
  }
}

function gravarAtalhoDeLojista(chave: string, valor: string): void {
  try {
    localStorage.setItem(chave, valor);
  } catch {
    // Sem armazenamento (bloqueado ou cheio): sem atalho na próxima abertura.
  }
}

// `sb-<ref>-auth-token` (+ `-user`) e `sb-<ref>-auth-token-code-verifier`.
const ehChaveDaSessaoDoSupabase = (chave: string) =>
  chave.includes("-auth-token") || chave.includes("-code-verifier");

function limparChavesDaSessaoDoSupabase() {
  // A sessão que só existe na cópia em memória (aparelho cheio) não aparece
  // na varredura abaixo; `getSession` a leria e RENOVARIA a conta que saiu.
  esquecerDaMemoriaDoLocal(ehChaveDaSessaoDoSupabase);
  if (typeof window === "undefined") return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && ehChaveDaSessaoDoSupabase(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Armazenamento bloqueado: não há token local que se alcance.
  }
}

function clearLocalUserData() {
  // lote-752: a sessão caiu com a tela de pagamento da conta aberta? O checkout
  // de visitante que remonta logo depois avisa em vez de oferecer outra
  // compra. Só memória do módulo, nenhum dado da conta; nunca lança.
  anotarSessaoQueCaiu();
  // CPF e e-mail do cadastro não ficam no aparelho depois da sessão encerrada.
  removerPendente();
  // admin_cache-17 — os quatro caches de admin (customers/coupons/reviews/
  // questions) são variáveis de módulo em src/utils/admin_cache.ts, fora do
  // localStorage: sem esta chamada, sobreviviam ao logout e o próximo login
  // na mesma aba via `onAuthStateChange` (tablet de balcão compartilhado)
  // reaproveitava o cache do lojista anterior. Fica ANTES do `return` de
  // SSR/teste sem `window` de propósito — memória de módulo não depende de
  // `window`, e assim continua valendo em qualquer ambiente que chame esta
  // função.
  limparCachesDeAdmin();
  // Caça 4 (A1): o cofre local (IndexedDB) também sobrevive ao "Sair" — cupons
  // e, para lojista, o catálogo de admin com custo. A marca "é lojista" mora
  // no `localStorage` e é apagada logo abaixo, por isso é lida AGORA.
  // Disparar-e-esquecer, nunca lança.
  esquecerCofreDeQuemSaiu(haMarcaDeLojistaNoAparelho());
  // As avaliações guardadas por produto (mapa em memória; as chaves do
  // `localStorage` caem na varredura abaixo) podem trazer avaliações ainda não
  // aprovadas, com o nome do autor, e sobreviviam ao "Sair".
  esvaziarAvaliacoesEmMemoria();
  // R12 (04/10/2026) — a gaveta de imagens do service worker pode ter
  // guardado endereço ASSINADO de bucket privado (foto de devolução) antes
  // da correção: pede ao SW que jogue fora o que não é público. Disparar-e-
  // esquecer, nunca lança — o logout não espera o SW nem depende dele.
  pedirAoSwPurgarArquivosPrivados();
  // A inscrição de push é do APARELHO e está no nome de quem saiu: sem
  // sessão (outra aba saiu, a sessão venceu) não há como apagar a linha dele
  // no servidor, mas desinscrever o navegador basta para o push parar de
  // chegar neste aparelho. O "Sair" feito aqui já cancelou antes (com
  // servidor); isto cobre o resto. Disparar-e-esquecer, nunca lança.
  void soltarInscricaoDoAparelho();
  // O "Agora não" do cartão de avisos do Início é do APARELHO no nome de quem
  // o tocou. Aparelho descadastrado + adiamento vivo = o alarme que existe
  // para pegar exatamente este caso (Sair e Entrar) ficaria calado por até 7
  // dias. Nunca lança.
  esquecerAdiamentoDosAvisos();
  // Recarga do checkout (04/10/2026): o id do pedido em pagamento que a aba
  // guarda para o PIX sobreviver ao F5 (src/lib/pedido-pendente-do-checkout.ts)
  // é da sessão de quem saiu. Mora no `sessionStorage`, não no
  // `localStorage` varrido abaixo; o próprio módulo protege o acesso (nunca
  // lança), por isso fica antes do `return` sem `window`.
  esquecerTodosOsPedidosPendentesDoCheckout();
  // O recibo ("Seu pedido já foi feito" no F5) é da sessão de quem saiu:
  // numa aba compartilhada, a próxima pessoa nunca lê o pedido da anterior.
  esquecerReciboDoCheckout();
  // O rascunho do checkout (nome, WhatsApp, endereço, observações) também é da
  // sessão de quem saiu: só caía no sucesso da compra, e a próxima pessoa da
  // aba lia o que a anterior digitou. `sessionStorageSeguro` nunca lança.
  limparRascunhoDoCheckout(sessionStorageSeguro());
  // A escolha de "Retirar na loja" também é da sessão de quem saiu: não volta
  // para a próxima pessoa da aba. Nunca lança.
  limparRetiradaEscolhida(sessionStorageSeguro());
  // O rascunho do pedido de devolução (texto da cliente) idem. Nunca lança.
  limparTodosOsRascunhosDaDevolucao();
  // O rascunho do formulário de endereço (por conta/convidado e endereço) idem. Nunca lança.
  limparTodosOsRascunhosDoEndereco();
  limparPedidoSemResposta();
  // As chaves anti-repetição de lançamentos do Financeiro que ficaram "pode
  // ter sido salvo" (tentativasEmAberto.ts) ficam DE PROPÓSITO: levam o dono
  // junto, então outra conta nunca as usa, e quem sai e volta em 10 minutos
  // precisa delas para salvar igual sem lançar em dobro.
  esquecerRastreioDeConvidado();
  esquecerDadosLocaisDaConta();
  // Avisa o carrinho já montado quando o aparelho é limpo sem troca de conta.
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("ikcous:dados-da-conta-apagados"));
  }
}

// A parte da limpeza que mora no `localStorage` do aparelho (carrinho, CEP,
// pedidos e endereços guardados, rascunhos antigos). Separada de
// `clearLocalUserData` para a TROCA DIRETA de conta (A -> B sem SIGNED_OUT)
// aplicar exatamente esta limpeza, sem cópia: o "Sair" apagava o CEP e os
// pedidos da A, a troca direta deixava os dois para a B.
//
// Armazenamento bloqueado pelo navegador (o ACESSO lança SecurityError): não há
// o que apagar que se possa alcançar, e a exceção não pode abortar o "Sair" nem
// a troca de conta (a tela ficava presa no carregamento).
function esquecerDadosLocaisDaConta() {
  esquecerPerguntasGuardadas();
  esquecerRecomendacoesEmMemoria();
  try {
    apagarDadosLocaisDaConta();
  } catch (erro) {
    console.warn("[Auth] armazenamento do aparelho indisponível:", erro);
  }
}

// Marca da última conta com sessão neste aparelho (prefixo `ikcous_` já
// sobrevive à purga de versão em localStoragePurgeWhitelist.ts). Gravada ao
// hidratar/entrar numa conta e removida em `apagarDadosLocaisDaConta()`:
// permite provar no boot seguinte que havia uma conta mesmo quando o
// GoTrueClient já apagou `sb-*-auth-token` antes de `AuthProvider` montar.
const CHAVE_CONTA_DO_APARELHO = "ikcous_conta_ativa_aparelho";

function lerContaDoAparelho(): string | null {
  const uid = localStorageSeguro().getItem(CHAVE_CONTA_DO_APARELHO);
  return uid && uid.length > 0 ? uid : null;
}

function registrarContaNoAparelho(userId: string): void {
  if (!userId) return;
  localStorageSeguro().setItem(CHAVE_CONTA_DO_APARELHO, userId);
}

// Chaves que só existem depois de uma conta autenticada passar pelo aparelho
// (visitante que nunca entrou não grava nenhuma delas; `apagarDadosLocaisDaConta`
// apaga todas). Cobre também aparelhos que já tinham conta antes de
// `CHAVE_CONTA_DO_APARELHO` existir.
function haResiduoDeContaNoAparelho(): boolean {
  if (lerContaDoAparelho() !== null) return true;
  if (typeof window === "undefined") return false;
  try {
    if (
      localStorage.getItem("marketplace_cart_confirmado_v1") !== null ||
      localStorage.getItem("marketplace_cart_account_tombstones_v1") !== null
    ) {
      return true;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key?.startsWith("ikcous_is_admin_") ||
        key?.startsWith("ikcous_orders_cache_") ||
        key?.startsWith("ikcous_addresses_cache_")
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function lerSessaoDoArmazenamento(): {
  sessao: Session | null;
  legivel: boolean;
} {
  if (typeof window === "undefined") {
    return { sessao: null, legivel: false };
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.includes("-auth-token") && !key.includes("-code-verifier")) {
        const item = localStorage.getItem(key);
        if (!item) continue;
        try {
          const parsed = JSON.parse(item);
          const sessao = parsed?.currentSession || parsed;
          if (sessao?.access_token && sessao.user) {
            return { sessao: sessao as Session, legivel: true };
          }
        } catch {
          // Ignora entrada malformada e continua procurando.
        }
      }
    }
    return { sessao: null, legivel: true };
  } catch (e) {
    console.error("[Auth] Error reading cached session:", e);
    return { sessao: null, legivel: false };
  }
}

function ehErroTransitorioDeSessao(erro: unknown): boolean {
  if (!erro) return false;
  if (ehConsultaSemResposta(erro) || isAuthRetryableFetchError(erro)) {
    return true;
  }
  if (typeof erro === "object") {
    const registro = erro as { status?: unknown; name?: unknown };
    if (registro.name === "AuthRetryableFetchError") return true;
    if (
      typeof registro.status === "number" &&
      (registro.status === 0 ||
        registro.status === 408 ||
        registro.status === 429 ||
        registro.status >= 500)
    ) {
      return true;
    }
  }
  return false;
}

function ehRecusaDefinitivaDeSessao(erro: unknown): boolean {
  if (!erro || ehErroTransitorioDeSessao(erro)) return false;
  if (typeof erro !== "object") return false;
  const registro = erro as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (
    typeof registro.status === "number" &&
    (registro.status === 400 ||
      registro.status === 401 ||
      registro.status === 403)
  ) {
    return true;
  }
  if (
    typeof registro.code === "string" &&
    /^(refresh_token_(not_found|already_used)|invalid_grant|session_(not_found|expired)|bad_jwt|user_(not_found|banned))$/.test(
      registro.code,
    )
  ) {
    return true;
  }
  return (
    typeof registro.message === "string" &&
    /invalid refresh token|refresh token not found|invalid_grant|invalid token|not found/i.test(
      registro.message,
    )
  );
}

function apagarDadosLocaisDaConta() {
  if (typeof window === "undefined") return;
  // O CEP é PII (o checkout o pré-preenche) e é gravado pelo armazenamento
  // seguro: aparelho cheio ou bloqueado o deixa só numa cópia em memória, que o
  // `localStorage.removeItem` cru não alcança. Vem ANTES dos acessos crus
  // abaixo, que lançam com o armazenamento bloqueado e abortariam a limpeza.
  localStorageSeguro().removeItem("ikcous_last_shipping_cep");
  localStorageSeguro().removeItem(CHAVE_CONTA_DO_APARELHO);
  // A chave da compra e o recibo têm a mesma cópia em memória. Mesmo critério
  // da varredura no fim desta função: só a chave vigente e opaca de uma conta
  // fica; a do visitante, a vencida, a de CEP em claro e o recibo saem.
  esquecerDaMemoriaDoLocal(
    (chave) =>
      (chave.startsWith(PREFIXO_DA_CHAVE_DO_PEDIDO) &&
        !chaveDoPedidoPodeFicarAoSair(chave, localStorageSeguro())) ||
      chave.startsWith(PREFIXO_DO_RECIBO_DA_COMPRA),
  );
  // L10 — as FILAS offline (`orders_`/`products_offline_updates_queue:<uid>`)
  // e os RASCUNHOS do admin (`admin_banner_form_draft:<uid>`,
  // `admin_pdv_venda_draft:<uid>`, `ikcous_product_form_draft…:<uid>`) são
  // por usuário e ficam de propósito: são escrita pendente legítima e
  // trabalho em curso do dono, que os reencontra ao voltar. O que se apaga
  // aqui são só os rascunhos de ANTES desse desenho — chave sem `:<uid>`,
  // que nenhum código lê mais: o do PDV pode levar nome e WhatsApp de cliente.
  localStorage.removeItem("admin_pdv_venda_draft");
  localStorage.removeItem("admin_banner_form_draft");
  localStorage.removeItem("ikcous_product_form_draft");
  localStorage.removeItem("marketplace_cart_v1");
  // As lápides (CartContext) dizem "esta linha foi tirada às T" por até 7 dias:
  // se ficam, a conta que entra tem a linha dela escondida por um tirar da outra.
  localStorage.removeItem("marketplace_cart_tombstones_v1");
  localStorage.removeItem("marketplace_cart_account_tombstones_v1");
  // As linhas que o banco confirmou ter no carrinho da conta que saiu.
  localStorage.removeItem("marketplace_cart_confirmado_v1");
  localStorage.removeItem("ikcous_recently_viewed");
  localStorage.removeItem("ikcous_is_admin");
  // Rastro de navegação da pessoa anterior (useBehavioralPrefetch): telas
  // visitadas e transições Markov. Apagamento explícito aqui — a lista branca
  // de purga (`pwa_`) segue protegendo outras rotinas.
  localStorage.removeItem("pwa_nav_history");
  // Cópias por produto (recomendações, avaliações, perguntas e seus registros
  // de ordem `ikcous_lru:*`) entregam os últimos 20 produtos abertos.
  liberarCopiasPorProduto();
  // Revisão de contexto limpo do diff (achado 2) — o CEP também é PII do
  // usuário logado: `ikcous_last_shipping_cep` (apagado no topo desta função) é
  // lido na montagem do checkout e do calculador de frete, e
  // `ikcous_shipping_cache_<cep>` carrega o CEP no PRÓPRIO NOME da chave
  // (visível no DevTools sem abrir valor nenhum). Sem isto, cliente B via o CEP
  // de cliente A pré-preenchido num dispositivo compartilhado.
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (
      key?.startsWith("ikcous_is_admin_") ||
      key?.startsWith("ikcous_orders_cache_") ||
      key?.startsWith("ikcous_addresses_cache_") ||
      key?.startsWith("ikcous_shipping_cache_") ||
      key?.startsWith("markov_") ||
      // Uma compra da conta pode ter chegado mesmo sem a resposta. A chave
      // vigente e sem CEP em claro só será lida pela mesma conta ao voltar;
      // qualquer outra (convidado, vencida, impressão em claro) sai aqui.
      (key?.startsWith(PREFIXO_DA_CHAVE_DO_PEDIDO) &&
        !chaveDoPedidoPodeFicarAoSair(key, localStorage)) ||
      // O recibo da compra concluída (2 min) não fica para o próximo da aba.
      key?.startsWith(PREFIXO_DO_RECIBO_DA_COMPRA) ||
      key?.startsWith(REVIEWS_CACHE_KEY_PREFIX) ||
      // A busca digitada nas listas do painel (`admin_<lista>_search_query`)
      // pode ser nome ou WhatsApp de cliente. Modo de lista e filtros ficam.
      (key?.startsWith("admin_") && key.endsWith("_search_query")) ||
      // A lista de Produtos guarda a busca com outro sufixo (o nome da chave
      // fica: renomear perderia a busca de quem já está logado).
      key === "admin_products_search_term" ||
      // L10 — rascunho de edição de produto de ANTES do desenho por usuário
      // (`…_edit_<id>`, sem `:<uid>`; o id é um UUID, nunca tem `:`).
      (key?.startsWith("ikcous_product_form_draft_edit_") && !key.includes(":"))
    ) {
      localStorage.removeItem(key);
    }
  }
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  // Antes de montar o roteador: a saída para o Google não preserva history.state.
  const [retornoGoogle] = useState(retomarDestinoGoogle);
  const destinoGooglePendenteRef = useRef(retornoGoogle.estado);
  const restaurarDestinoGoogle = useCallback(() => {
    // O SDK implícito limpa o hash e perde history.state ANTES de SIGNED_IN.
    // Usa o retrato validado do sessionStorage uma única vez, só no login.
    const pendente = destinoGooglePendenteRef.current;
    if (!pendente) return;
    destinoGooglePendenteRef.current = null;
    if (
      (location.pathname === "/auth" || location.pathname === "/login") &&
      history.state == null
    ) {
      history.replaceState(pendente, "");
    }
  }, []);
  const [bootRecuperacao] = useState(() => {
    const link = lerLinkDeRecuperacaoDaUrl();
    // Synchronously recover session from localStorage to prevent screen flash/delay on boot
    const cache = lerSessaoDoArmazenamento().sessao;
    const recuperacaoRetomada =
      !link.ativo &&
      typeof window !== "undefined" &&
      !enderecoTrazErroDeLink(window.location.search, window.location.hash) &&
      recuperacaoEmAndamento(cache?.user?.id ?? null);
    return { link, cache, recuperacaoRetomada };
  });
  const linkInicial = bootRecuperacao.link;
  const cachedSession = bootRecuperacao.cache;
  // Quando o endereço traz um link de recuperação novo, NUNCA hidratamos a
  // sessão em cache (que pode ser de outra conta no navegador): esperamos a
  // validação do próprio link chegar.
  const sessaoInicial = linkInicial.ativo ? null : cachedSession;

  const [session, setSession] = useState<Session | null>(sessaoInicial);
  const [user, setUser] = useState<User | null>(
    sessaoInicial ? sessaoInicial.user : null,
  );
  const [profile, setProfile] = useState<any | null>(null);
  const [loading, setLoading] = useState(!!sessaoInicial); // Non-blocking for guests, verifying for returned users
  // #123 — `adminStatus` NUNCA nasce confirmado a partir do texto em cache
  // (`getCachedSession()` é `JSON.parse` de `localStorage`, editável no
  // DevTools). Com sessão, nasce "unknown" e só a RPC promove para "admin"
  // ou "not-admin". Sem sessão, não há usuário para verificar.
  const [adminStatus, setAdminStatus] = useState<AdminStatus>(
    sessaoInicial?.user ? "unknown" : "not-admin",
  );
  // Rede lenta não rebaixa quem o servidor já confirmou (14/10/2026): o id de
  // quem o servidor confirmou como admin NESTA sessão (resposta bem-sucedida
  // dizendo `true`, nunca texto em cache). Só serve para uma recheca de
  // FUNDO (SIGNED_IN reanunciado ao voltar ao app, TOKEN_REFRESHED) não
  // rebaixar por estouro de tempo ou erro de rede/HTTP — só um "não" REAL
  // rebaixa. Vive só em memória: nunca nasce do `localStorage`. Só
  // `applyResult` a preenche, e o ramo "manter" nunca PROMOVE ninguém: só
  // deixa de rebaixar. Esquece-se num "não" real e quando a pessoa ativa
  // muda (troca de conta, saída).
  const adminConfirmadoRef = useRef<string | null>(null);
  // O servidor NÃO respondeu se esta pessoa é dona (estouro de tempo ou erro de
  // rede/HTTP, sem confirmação prévia nesta sessão). NÃO é "não é dona":
  // `adminStatus` fica "unknown" (nada se decide por ele) e esta bandeira é só
  // o sinal para a tela oferecer "Tentar de novo" em vez de expulsar. Só um
  // veredito (`applyResult`), a troca de pessoa ou a saída a derrubam.
  const [adminVerificacaoFalhou, setAdminVerificacaoFalhou] = useState(false);
  const isAdmin = adminStatus === "admin";
  // O texto do aparelho não promove ninguém: aqui ele só escolhe quem recebe o
  // aviso com "Tentar de novo" quando o servidor não respondeu.
  const lojistaSemConfirmacao =
    adminVerificacaoFalhou &&
    adminStatus === "unknown" &&
    !!user &&
    lerAtalhoDeLojista(`ikcous_is_admin_${user.id}`) === "true";
  // Link de "esqueci a senha" VENCIDO ou já usado: o servidor devolve a pessoa
  // com o erro no endereço (`error_code=otp_expired`, no hash ou na query) e o
  // `?type=recovery` continua lá. Com `error_code` o app NÃO entra em modo
  // nova senha (sem sessão a troca nunca funciona e a pessoa só lia "Não foi
  // possível atualizar sua senha"): a tela "Recuperar" abre com o aviso. Sem
  // `error_code` o caminho que funciona é idêntico ao de antes.
  //
  // O mesmo erro volta para o link de CONFIRMAÇÃO de cadastro vencido, e esse
  // NÃO leva `type=recovery`: só o link de recuperação leva (ver
  // `resetPassword`). Sem separar os dois, quem só queria confirmar o cadastro
  // caía na tela "Recuperar senha". Um único estado guarda de que tipo é o
  // erro; as duas bandeiras abaixo saem dele.
  const [erroDoLinkNoEndereco, setErroDoLinkNoEndereco] = useState<
    "recuperacao" | "confirmacao" | null
  >(() => {
    if (typeof window === "undefined") return null;
    const { search, hash } = window.location;
    if (retornoGoogle.mensagem || !enderecoTrazErroDeLink(search, hash))
      return null;
    return enderecoEhDeRecuperacao(search, hash)
      ? "recuperacao"
      : "confirmacao";
  });
  const linkDeRecuperacaoVencido = erroDoLinkNoEndereco === "recuperacao";
  const linkDeConfirmacaoVencido = erroDoLinkNoEndereco === "confirmacao";
  const limparLinkDeRecuperacaoVencido = useCallback(
    () =>
      setErroDoLinkNoEndereco((atual) =>
        atual === "recuperacao" ? null : atual,
      ),
    [],
  );
  const limparLinkDeConfirmacaoVencido = useCallback(
    () =>
      setErroDoLinkNoEndereco((atual) =>
        atual === "confirmacao" ? null : atual,
      ),
    [],
  );
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(
    () => linkInicial.ativo || bootRecuperacao.recuperacaoRetomada,
  );
  const [estadoDaRecuperacao, setEstadoDaRecuperacao] =
    useState<EstadoDaRecuperacao>(() =>
      linkInicial.ativo
        ? "validando"
        : bootRecuperacao.recuperacaoRetomada
          ? "pronta"
          : "inativa",
    );
  const isPasswordRecoveryRef = useRef(isPasswordRecovery);
  useLayoutEffect(() => {
    isPasswordRecoveryRef.current = isPasswordRecovery;
  }, [isPasswordRecovery]);
  const estadoDaRecuperacaoRef =
    useRef<EstadoDaRecuperacao>(estadoDaRecuperacao);
  useLayoutEffect(() => {
    estadoDaRecuperacaoRef.current = estadoDaRecuperacao;
  }, [estadoDaRecuperacao]);

  const aguardandoLinkRef = useRef(linkInicial.ativo);
  const linkDeRecuperacaoRef = useRef<DadosDoLinkDeRecuperacao | null>(
    linkInicial.ativo ? linkInicial : null,
  );
  const sessaoAnteriorDoCacheRef = useRef<CacheAnteriorDaRecuperacao | null>(
    linkInicial.ativo && cachedSession?.user?.id
      ? {
          userId: cachedSession.user.id,
          accessToken: cachedSession.access_token,
        }
      : null,
  );
  const prazoValidacaoLinkRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const contaDaRecuperacaoRef = useRef<string | null>(
    bootRecuperacao.recuperacaoRetomada
      ? (sessaoInicial?.user?.id ?? null)
      : null,
  );

  const limparTemporizadorDeValidacaoDoLink = useCallback(() => {
    if (prazoValidacaoLinkRef.current !== null) {
      clearTimeout(prazoValidacaoLinkRef.current);
      prazoValidacaoLinkRef.current = null;
    }
  }, []);

  const definirModoRecuperacao = useCallback(
    (valor: boolean) => {
      if (!valor) {
        limparTemporizadorDeValidacaoDoLink();
        aguardandoLinkRef.current = false;
        linkDeRecuperacaoRef.current = null;
        sessaoAnteriorDoCacheRef.current = null;
        contaDaRecuperacaoRef.current = null;
        estadoDaRecuperacaoRef.current = "inativa";
        setEstadoDaRecuperacao("inativa");
        setIsPasswordRecovery(false);
        return;
      }
      if (estadoDaRecuperacaoRef.current === "inativa") {
        estadoDaRecuperacaoRef.current = "pronta";
        setEstadoDaRecuperacao("pronta");
      }
      setIsPasswordRecovery(true);
    },
    [limparTemporizadorDeValidacaoDoLink],
  );

  const marcarErroDeRedeNaRecuperacao = useCallback(() => {
    limparTemporizadorDeValidacaoDoLink();
    if (!aguardandoLinkRef.current) return;
    estadoDaRecuperacaoRef.current = "erro-rede";
    setEstadoDaRecuperacao("erro-rede");
  }, [limparTemporizadorDeValidacaoDoLink]);

  const concluirValidacaoDoLink = useCallback(
    (sessaoValidada: Session) => {
      limparTemporizadorDeValidacaoDoLink();
      aguardandoLinkRef.current = false;
      linkDeRecuperacaoRef.current = null;
      sessaoAnteriorDoCacheRef.current = null;
      const uid = sessaoValidada.user?.id ?? null;
      contaDaRecuperacaoRef.current = uid;
      estadoDaRecuperacaoRef.current = "pronta";
      setEstadoDaRecuperacao("pronta");
      iniciarRecuperacao(uid);
      setIsPasswordRecovery(true);
    },
    [limparTemporizadorDeValidacaoDoLink],
  );

  const limparDadosDaContaAnterior = useCallback(
    (contaAnteriorId: string, contaNovaId?: string) => {
      setProfile(null);
      // Cadastro pendente (CPF): apaga o da conta anterior (ou de outra conta),
      // preservando um eventual pendente da conta que acabou de entrar para
      // `retomarCpfPendente` gravar em seguida.
      const pendente = lerPendente();
      if (pendente && pendente.userId !== contaNovaId) {
        removerPendente();
      }
      limparCachesDeAdmin();
      esquecerCofreDeQuemSaiu(ehLojistaPelaMarcaDoAparelho(contaAnteriorId));
      esquecerAvaliacoesGuardadas();
      pedirAoSwPurgarArquivosPrivados();
      void soltarInscricaoDoAparelho();
      esquecerAdiamentoDosAvisos();
      // Pedido pendente, recibo e rascunhos da conta anterior (em sessionStorage)
      // não podem ficar para a conta que está entrando, sem apagar o que já for
      // da conta nova.
      esquecerTodosOsPedidosPendentesDoCheckout(contaNovaId);
      if (!contaNovaId || lerReciboDoCheckout(contaNovaId) === null) {
        esquecerReciboDoCheckout();
      }
      const sessaoArmazem = sessionStorageSeguro();
      const rascunhoCheckout = lerRascunhoDoCheckout(sessaoArmazem);
      if (
        !contaNovaId ||
        !rascunhoCheckout ||
        rascunhoCheckout.contaDosDados !== contaNovaId ||
        (rascunhoCheckout.contaDoCupom !== null &&
          rascunhoCheckout.contaDoCupom !== undefined &&
          rascunhoCheckout.contaDoCupom !== contaNovaId)
      ) {
        limparRascunhoDoCheckout(sessaoArmazem);
      }
      // Mesma regra de dono do rascunho: a marca de OUTRA conta cai; a de
      // convidado vale para quem entrou no meio da compra.
      limparRetiradaDeOutraConta(sessaoArmazem, contaNovaId ?? null);
      limparTodosOsRascunhosDaDevolucao(contaNovaId);
      // Rascunho de endereço em sessionStorage era da conta anterior.
      limparTodosOsRascunhosDoEndereco();
      limparPedidoSemResposta();
      esquecerRastreioDeConvidado();
      // Por último: vem depois de `ehLojistaPelaMarcaDoAparelho` (acima), que lê
      // a marca da anterior que esta limpeza apaga.
      esquecerDadosLocaisDaConta();
    },
    [],
  );

  useEffect(() => {
    if (estadoDaRecuperacao !== "validando" || !aguardandoLinkRef.current) {
      limparTemporizadorDeValidacaoDoLink();
      return;
    }
    limparTemporizadorDeValidacaoDoLink();
    prazoValidacaoLinkRef.current = setTimeout(() => {
      prazoValidacaoLinkRef.current = null;
      if (!aguardandoLinkRef.current) return;
      estadoDaRecuperacaoRef.current = "erro-rede";
      setEstadoDaRecuperacao("erro-rede");
    }, PRAZO_DA_AUTENTICACAO_MS);
    return limparTemporizadorDeValidacaoDoLink;
  }, [estadoDaRecuperacao, limparTemporizadorDeValidacaoDoLink]);

  // Revisão de segurança (23/09/2026): o TTL de 24 h do CPF pendente do
  // cadastro só era cobrado dentro da retomada, que exige sessão. Num
  // aparelho compartilhado onde ninguém volta a entrar numa conta, o
  // registro vencido ficaria para sempre. `lerPendente` já apaga o que
  // venceu (ou está corrompido) — chamá-la ao montar, com ou sem sessão,
  // faz o prazo valer sempre.
  useEffect(() => {
    lerPendente();
  }, []);

  useEffect(() => {
    if (isPasswordRecovery && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("type")) {
        url.searchParams.delete("type");
        window.history.replaceState(
          window.history.state,
          document.title,
          url.pathname + url.search + url.hash,
        );
      }
    }
  }, [isPasswordRecovery]);

  // O erro do link é lido uma vez (acima); aqui ele sai do endereço, para um
  // F5 não repetir o aviso nem reabrir a tela por causa de um link já tratado.
  useEffect(() => {
    if (
      (linkDeRecuperacaoVencido || linkDeConfirmacaoVencido) &&
      typeof window !== "undefined"
    ) {
      const url = new URL(window.location.href);
      window.history.replaceState(
        {},
        document.title,
        enderecoSemOErroDoLink(url),
      );
    }
  }, [linkDeRecuperacaoVencido, linkDeConfirmacaoVencido]);

  // #121 — precisa existir ANTES de `checkAdmin`: é a guarda que decide, na
  // resolução de uma verificação, se o usuário que a disparou ainda é o
  // ativo (troca de conta no meio da checagem não pode gravar por cima).
  const activeUserIdRef = useRef<string | null>(
    sessaoInicial?.user?.id || null,
  );
  // Conta lida do cache síncrono no boot, ainda sujeita à confirmação/remoção
  // pelo GoTrueClient (zerada ao confirmar sessão, sair ou limpar no boot).
  const contaDoCacheNoBootRef = useRef<string | null>(
    sessaoInicial?.user?.id ?? null,
  );
  // Falha transitória no boot (rede/offline/429/exceção): impede um
  // `INITIAL_SESSION` sem sessão logo depois de apagar dados locais.
  const erroTransitorioNoBootRef = useRef(false);
  // Garante que a limpeza de sessão ausente no boot rode no máximo uma vez
  // mesmo quando `getSession()` e `INITIAL_SESSION(null)` chegam em sequência.
  const limpezaDoBootConcluidaRef = useRef(false);
  const contaAindaTemAcessoAdmin = useCallback(
    (id: string) =>
      activeUserIdRef.current === id && adminConfirmadoRef.current === id,
    [],
  );
  // Uma resposta de cadastro iniciada antes de Sair não pode guardar CPF depois.
  const encerramentosDaSessaoRef = useRef(0);

  // A marca do modo "nova senha" acompanha o estado: nasce com ele e sai
  // quando ele acaba (troca concluída, saída, outra conta). Ver
  // src/lib/recuperacao-de-senha-em-andamento.ts.
  useEffect(() => {
    if (!isPasswordRecovery) {
      esquecerRecuperacao();
      return;
    }
    // Com outra conta já em cache enquanto o link novo ainda valida, não
    // gravamos marca aberta (`uid: null`): recarregar antes da validação
    // deixaria a conta em cache presa na tela de nova senha.
    if (
      aguardandoLinkRef.current &&
      sessaoAnteriorDoCacheRef.current !== null
    ) {
      esquecerRecuperacao();
      return;
    }
    garantirRecuperacao(activeUserIdRef.current);
  }, [isPasswordRecovery, estadoDaRecuperacao]);

  const checkAdmin = async (u: User | null | undefined) => {
    if (!u) {
      setAdminStatus("not-admin");
      return;
    }

    const userId = u.id;
    const cacheKey = `ikcous_is_admin_${userId}`;

    // Aplica o resultado só se o usuário verificado ainda for o ativo no
    // momento em que a checagem termina (#121) — sem isto, a checagem do
    // usuário que SAIU pode gravar `isAdmin`/cache por cima do usuário que
    // entrou depois, inclusive quando chega atrasada (promise órfã do
    // timeout, ver `networkCheck`).
    //
    // Achado 2 (revisão #121/#123) — só um VEREDITO real (a RPC ou o fallback
    // em `profiles` respondeu) chega aqui e pode ser persistido: gravar
    // "false" no `localStorage` a partir de uma resposta que nunca chegou vira
    // uma conclusão permanente — nas cargas SEGUINTES, o Fast Path 2 leria esse
    // cache e resolveria "not-admin" antes de qualquer rede, sem chance de
    // correção. O NÃO-VEREDITO (timeout de 3s ou erro de rede, ver o `catch`
    // mais abaixo) não passa por aqui: não decide nem "sim" nem "não".
    const applyResult = (isAdminResult: boolean) => {
      if (activeUserIdRef.current !== userId) {
        console.debug(
          "[Auth] Discarding stale admin check result for user:",
          userId,
        );
        return;
      }
      // Rebaixamento (a dona tirou o cargo): um "não" REAL do servidor para
      // quem era lojista -- pela marca do aparelho OU pela confirmação desta
      // sessão. Lido ANTES de a marca virar "false" logo abaixo: o "Sair"
      // decide limpar o catálogo de lojista (custo, produto pausado) pelas
      // marcas "true" do aparelho, e sem elas esse resíduo ficava no cofre
      // local para sempre. Só aqui (veredito real, usuário ainda ativo): erro
      // de rede nunca chega a esta função, e quem nunca foi lojista não perde
      // o catálogo público que a vitrine usa offline. Antes de o estado mudar,
      // para o aviso às gravações em voo valer para a rodada do motor que
      // reinicia como não-admin.
      if (
        !isAdminResult &&
        (lerAtalhoDeLojista(cacheKey) === "true" ||
          adminConfirmadoRef.current === userId)
      ) {
        limparCachesDeAdmin();
        esquecerCofreDeQuemSaiu(true);
      }
      setAdminStatus(isAdminResult ? "admin" : "not-admin");
      setAdminVerificacaoFalhou(false);
      gravarAtalhoDeLojista(cacheKey, isAdminResult ? "true" : "false");
      // Só um VEREDITO do servidor confirma — e só ele rebaixa: um "não" real
      // esquece a confirmação.
      adminConfirmadoRef.current = isAdminResult ? userId : null;
    };

    // Recheca de FUNDO de quem o servidor já confirmou admin nesta sessão:
    // estouro de tempo ou erro de rede/HTTP não é "não" — o painel aberto
    // (cadastro em andamento, foto subindo) não pode ser trocado por "Acesso
    // restrito" por causa de uma resposta que não chegou. A guarda do
    // usuário ativo continua valendo (troca de conta no meio da checagem).
    const jaConfirmadoNestaSessao = () => adminConfirmadoRef.current === userId;

    // #123 — a sessão local é texto que o usuário edita no DevTools; o
    // supabase-js não valida a assinatura do JWT no cliente. `app_metadata`
    // NUNCA confirma admin por si só — só a RPC abaixo (ou o fallback em
    // `profiles`), verificada pelo servidor nesta carga de página, decide.

    // Fast Path 2: Local Cache (Immediate return for confirmed customers, keyed by user ID)
    const cachedAdmin = lerAtalhoDeLojista(cacheKey);
    // Quem o servidor já confirmou nesta sessão não toma o atalho: um "false"
    // no aparelho (de outra aba, de antes) não rebaixa antes de a rede falar.
    //
    // NO PAINEL o atalho não vale (r63-b): quem acabou de ser promovida ainda
    // guarda "false" do tempo de cliente, e abrir /admin direto a mandava
    // embora com "Acesso restrito" ANTES de a rede dizer que já é lojista.
    // No painel `adminStatus` fica "unknown" (carregando) até a RPC responder;
    // falha ou estouro cai no "Tentar de novo" (ramo da rede, logo abaixo).
    // Fora do painel o atalho segue igual: a vitrine não espera a rede.
    if (
      cachedAdmin === "false" &&
      !jaConfirmadoNestaSessao() &&
      !enderecoEhDoPainel(window.location.pathname)
    ) {
      setAdminStatus("not-admin");
      // Run background check to sync with potential admin status updates without blocking initial load
      networkCheck()
        .then((result) => applyResult(result))
        .catch((err) =>
          console.error("[Auth] background networkCheck error:", err),
        );
      return;
    }

    // Network validation (Heavy). Resolve o booleano — não escreve estado
    // nem localStorage por conta própria; quem faz isso é `applyResult`,
    // guardado pelo usuário ativo. Timeout/erro REJEITA em vez de resolver
    // `false` — quem decide o que fazer com um não-veredito é quem chama
    // (o `catch` mais abaixo), não esta função.
    async function networkCheck(): Promise<boolean> {
      if (checkInFlight && checkInFlight.userId === userId) {
        // Mesmo usuário já tem uma verificação em voo: reaproveita a
        // promise dela em vez de disparar outra RPC.
        return checkInFlight.promise;
      }

      // Usuário diferente (ou nenhuma verificação em voo): inicia a
      // própria, sem esperar nem descartar a de outro usuário.
      const myCheck = (async (): Promise<boolean> => {
        const queryPromise = (async (): Promise<boolean> => {
          // Caça 28/11/2026 — um "não" só é veredito com a sessão DELA. Com a
          // renovação do token falhando por rede, o auth-js guarda a falha por
          // 60 s e `getSession()` devolve sessão vazia; o supabase-js manda a
          // chave anônima e `is_admin` responde `false` para quem não sabe quem
          // pergunta. Esse "não" falso rebaixava a lojista e apagava o atalho.
          // A sessão é lida antes (começa junto com a pergunta, para não a
          // atrasar) e depois da resposta: renovar no meio do caminho não
          // legitima um "não" que saiu com a chave anônima. Sem as duas, é
          // não-veredito (rejeita): nada promove, nada rebaixa, nada se grava,
          // e o próximo TOKEN_REFRESHED/SIGNED_IN da mesma conta pergunta de
          // novo. O "sim" não passa por aqui: a chave anônima nunca o produz.
          const sessaoDelaAntes = sessaoAindaEhDoDono(userId);
          const naoComASessaoDela = async (): Promise<false> => {
            const [antes, depois] = await Promise.all([
              sessaoDelaAntes,
              sessaoAindaEhDoDono(userId),
            ]);
            if (!antes || !depois) {
              throw new Error(
                "Admin check inconclusive (session not the user's)",
              );
            }
            return false;
          };

          // First try direct RPC (fastest, most secure)
          const { data, error } = await supabase.rpc("is_admin");
          if (!error && typeof data === "boolean") {
            return data || naoComASessaoDela();
          }

          // Fallback: check profiles table
          const { data: profile, error: profileError } = await supabase
            .from("profiles")
            .select("role")
            .eq("id", userId)
            .single();

          // Erro aqui (401, rede, linha invisível) NÃO é "não é dona": é a
          // ausência de resposta. Vira não-veredito (rejeita) — antes
          // devolvia `false` como se o servidor tivesse negado, e isso
          // rebaixava a dona e gravava "false" no aparelho (o Fast Path 2
          // lê no próximo abrir). Só uma resposta bem-sucedida decide.
          if (profileError) {
            throw new Error("Admin check inconclusive (profiles fallback)");
          }
          return profile?.role === "admin" || naoComASessaoDela();
        })();

        // Add a resilient 3-second timeout limit to the network query
        const timeoutPromise = new Promise<boolean>((_, reject) =>
          setTimeout(() => reject(new Error("Admin check timeout")), 3000),
        );

        return Promise.race([queryPromise, timeoutPromise]);
      })();

      checkInFlight = { userId, promise: myCheck };

      try {
        return await myCheck;
      } finally {
        // Anotado 3 (revisão #121/#123) — compara pela IDENTIDADE da
        // promise, não pelo `userId`. Só o `userId` não distingue DUAS
        // checagens do MESMO usuário: na sequência A → B → A dentro da
        // mesma janela, a checagem ORIGINAL de A pode liquidar por último e,
        // comparando só o `userId`, apagaria o slot da SEGUNDA checagem de
        // A — que ainda está em voo — mesmo sem ser a dona dele.
        if (checkInFlight?.promise === myCheck) {
          checkInFlight = null;
        }
      }
    }

    // Await the network check to prevent privilege bypass on client spoofing.
    try {
      const result = await networkCheck();
      applyResult(result);
    } catch (err) {
      console.error("[Auth] Error/Timeout checking admin status:", err);
      if (jaConfirmadoNestaSessao()) {
        // Recheca de fundo que não obteve resposta: segue admin, sem tocar
        // no estado nem no aparelho. Um "sim" atrasado já não muda nada; um
        // "não" REAL na próxima recheca rebaixa (applyResult acima).
        return;
      }
      // Não-veredito (Achado 2): o servidor NÃO respondeu, e isso não diz que
      // a pessoa não é dona. Nada é gravado no aparelho e `adminStatus` NÃO vira
      // "not-admin" (era o que expulsava a lojista com "Acesso restrito" por
      // causa de internet ruim): fica "unknown" — o painel não abre, nenhuma
      // guarda decide — e a bandeira faz a tela oferecer "Tentar de novo".
      // `isAdmin` continua falso: nada do painel monta sem um "sim" do servidor
      // (e o banco barra os dados por `is_admin()` de qualquer jeito).
      if (activeUserIdRef.current !== userId) return;
      setAdminStatus("unknown");
      setAdminVerificacaoFalhou(true);
    }
  };

  useEffect(() => {
    // standalone fail-safe timer (v12.x reduced to 4s for instant UX recovery)
    const safetyTimeout = setTimeout(() => {
      setLoading((current) => {
        if (current) {
          console.log(
            "[Auth] Safety timeout (4s) reached. Unblocking UI forcefully.",
          );
          return false;
        }
        return current;
      });
    }, 4000);
    return () => clearTimeout(safetyTimeout);
  }, []);

  // Ordem das consultas do perfil: cada uma leva um número ao sair, e o maior
  // número já aplicado barra a resposta antiga que chega depois (a consulta
  // atrasada de um aparelho não recoloca o nome que outro aparelho trocou).
  const consultaDoPerfilRef = useRef(0);
  const perfilAplicadoRef = useRef(0);
  const fetchProfile = useCallback(async (passedUser?: User | null) => {
    try {
      let currentUser = passedUser;
      if (!currentUser) {
        const contaAntesDaLeitura = activeUserIdRef.current;
        const { data, error } = await aguardarComPrazo(
          supabase.auth.getSession(),
          PRAZO_LEITURA_PERFIL_E_CONTA_MS,
          () =>
            erroDeConsultaSemResposta(
              "Leitura da sessão no perfil sem resposta no prazo.",
            ),
        );
        if (error) throw error;
        currentUser = data.session?.user;
        if (!currentUser && activeUserIdRef.current === contaAntesDaLeitura) {
          setProfile(null);
        }
      }
      if (!currentUser || activeUserIdRef.current !== currentUser.id) {
        return false;
      }

      const consulta = ++consultaDoPerfilRef.current;
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(supabase.rpc("get_my_complete_profile")),
        PRAZO_LEITURA_PERFIL_E_CONTA_MS,
        () =>
          erroDeConsultaSemResposta("Leitura do perfil sem resposta no prazo."),
      );
      // A resposta pertence à conta que iniciou a leitura, mesmo chegando após a troca.
      if (activeUserIdRef.current !== currentUser.id) return false;
      if (error) {
        console.error("[Auth] Error fetching profile:", error);
        return false;
      }
      const profileData = Array.isArray(data) ? data[0] : data;
      if (!profileData) return false;
      // Uma leitura mais nova já foi aplicada: esta não atualizou a tela.
      if (consulta < perfilAplicadoRef.current) return false;
      perfilAplicadoRef.current = consulta;
      setProfile((prev: any) => {
        // Impede mudança de referência se os dados forem idênticos (previne re-renderização em cascata)
        if (prev && JSON.stringify(prev) === JSON.stringify(profileData))
          return prev;
        return profileData;
      });
      if (import.meta.env.DEV) console.log("[Auth] Profile fetched");
      return true;
    } catch (err) {
      console.error("[Auth] Profile fetch exception:", err);
      return false;
    }
  }, []);

  const hasInited = useRef(false);
  const isVerifying = useRef(false);
  const isFirstMount = useRef(true);

  useEffect(() => {
    // Encerramento local disparado pelo boot (normal ou sessão tardia) quando o
    // servidor prova que a sessão em cache não vale mais. Se `signOut` falhar,
    // lançar ou concluir sem emitir `SIGNED_OUT`, ainda limpamos estado React,
    // dados locais e chaves do Supabase — sem `toast.error` e sem derrubar uma
    // outra conta que tenha entrado concorrentemente enquanto `signOut` corria.
    const encerrarSessaoLocalDoBoot = async (contaVerificadaId: string) => {
      const encerramentosAntes = encerramentosDaSessaoRef.current;
      let signOutFalhou = false;
      try {
        const { error } = await supabase.auth.signOut({ scope: "local" });
        if (error) {
          signOutFalhou = true;
          console.error("[Auth] Boot local signOut failed:", error.message);
        }
      } catch (err) {
        signOutFalhou = true;
        console.error("[Auth] Boot local signOut exception:", err);
      }

      if (
        activeUserIdRef.current !== null &&
        activeUserIdRef.current !== contaVerificadaId
      ) {
        return;
      }

      limpezaDoBootConcluidaRef.current = true;
      contaDoCacheNoBootRef.current = null;
      activeUserIdRef.current = null;
      adminConfirmadoRef.current = null;
      contaDaRecuperacaoRef.current = null;
      setSession(null);
      setUser(null);
      setProfile(null);
      setAdminStatus("not-admin");
      setAdminVerificacaoFalhou(false);
      definirModoRecuperacao(false);

      if (
        signOutFalhou ||
        encerramentosDaSessaoRef.current === encerramentosAntes
      ) {
        encerramentosDaSessaoRef.current++;
        clearLocalUserData();
        limparChavesDaSessaoDoSupabase();
      }
    };

    // Prova dupla antes de limpar no boot quando `getSession()` / `INITIAL_SESSION`
    // resolvem SEM sessão (sem `SIGNED_OUT`):
    // 1) havia de fato uma conta neste aparelho (sessão em cache no mount ou
    //    marca/resíduo exclusivo de conta — nunca visitante que só montou sacola);
    // 2) a sessão foi recusada definitivamente pelo servidor (400/401/403 ≠ 429)
    //    OU o SDK removeu o token do storage (offline/rede/429 mantêm a chave
    //    `sb-*-auth-token` intacta no armazenamento para renovar depois).
    const deveLimparSessaoAusenteNoBoot = (erro: unknown): boolean => {
      if (
        limpezaDoBootConcluidaRef.current ||
        erroTransitorioNoBootRef.current
      ) {
        return false;
      }
      const haviaConta =
        contaDoCacheNoBootRef.current !== null ||
        activeUserIdRef.current !== null ||
        haResiduoDeContaNoAparelho();
      if (!haviaConta) return false;
      if (erro) {
        return ehRecusaDefinitivaDeSessao(erro);
      }
      const { sessao, legivel } = lerSessaoDoArmazenamento();
      return legivel && sessao === null;
    };

    const limparSessaoAusenteNoBoot = () => {
      if (limpezaDoBootConcluidaRef.current) return;
      // Nunca derruba outra conta (ou sessão recém-confirmada) que tenha entrado
      // concorrentemente enquanto o boot resolvia.
      if (
        activeUserIdRef.current !== null &&
        activeUserIdRef.current !== contaDoCacheNoBootRef.current
      ) {
        return;
      }
      limpezaDoBootConcluidaRef.current = true;
      contaDoCacheNoBootRef.current = null;
      destinoGooglePendenteRef.current = null;
      activeUserIdRef.current = null;
      adminConfirmadoRef.current = null;
      contaDaRecuperacaoRef.current = null;
      setSession(null);
      setUser(null);
      setProfile(null);
      setAdminStatus("not-admin");
      setAdminVerificacaoFalhou(false);
      definirModoRecuperacao(false);
      setLoading(false);
      encerramentosDaSessaoRef.current++;
      clearLocalUserData();
      limparChavesDaSessaoDoSupabase();
    };

    // Immediate session resolution with internal timeout guard
    const initAuth = async () => {
      if (hasInited.current) return;
      hasInited.current = true;
      console.log("[Auth] initAuth started");

      try {
        // Racing getSession against a timeout to prevent absolute hangs on mobile
        if (!initPromise) {
          initPromise = supabase.auth.getSession();
        }
        const sessionPromise = initPromise;
        const timeoutPromise = new Promise((resolve) =>
          setTimeout(() => resolve("timeout"), 3000),
        );

        const sessionRes = (await Promise.race([
          sessionPromise,
          timeoutPromise,
        ])) as Awaited<typeof sessionPromise> | "timeout";

        if (sessionRes === "timeout") {
          console.warn("[Auth] getSession timed out. Moving to listener.");
          // Defeito da prova de rua (01/09): a promise do getSession continua
          // viva, mas a resposta era DESCARTADA — no celular com rede lenta a
          // sessão chegava depois e ninguém a aplicava: a loja tratava
          // usuário logado como deslogado (banner "Faça login") até um
          // re-render qualquer. A resposta tardia é aplicada aqui — com uma
          // guarda: se JÁ existe usuário ativo (o listener processou algo
          // mais novo, ex. login novo), a resposta do boot é velha e não
          // derruba quem está ativo.
          initPromise
            .then((tardia) => {
              const sessaoTardia = tardia?.data?.session ?? null;
              if (aguardandoLinkRef.current) {
                if (
                  sessaoTardia?.user &&
                  sessaoPertenceAoLinkDeRecuperacao(
                    sessaoTardia,
                    "INITIAL_SESSION",
                    linkDeRecuperacaoRef.current,
                    sessaoAnteriorDoCacheRef.current,
                  )
                ) {
                  const contaCacheAnterior =
                    sessaoAnteriorDoCacheRef.current?.userId ?? null;
                  concluirValidacaoDoLink(sessaoTardia);
                  if (
                    contaCacheAnterior &&
                    contaCacheAnterior !== sessaoTardia.user.id
                  ) {
                    adminConfirmadoRef.current = null;
                    setAdminVerificacaoFalhou(false);
                    limparDadosDaContaAnterior(
                      contaCacheAnterior,
                      sessaoTardia.user.id,
                    );
                  }
                } else {
                  if (tardia?.error) {
                    if (ehErroTransitorioDeRecuperacao(tardia.error)) {
                      marcarErroDeRedeNaRecuperacao();
                    } else {
                      definirModoRecuperacao(false);
                      setErroDoLinkNoEndereco("recuperacao");
                    }
                  } else if (
                    !sessaoTardia &&
                    !linkDeRecuperacaoRef.current?.temCredenciais &&
                    sessaoAnteriorDoCacheRef.current === null
                  ) {
                    limparTemporizadorDeValidacaoDoLink();
                    aguardandoLinkRef.current = false;
                    linkDeRecuperacaoRef.current = null;
                    estadoDaRecuperacaoRef.current = "pronta";
                    setEstadoDaRecuperacao("pronta");
                  }
                  return;
                }
              }
              if (!sessaoTardia?.user) {
                if (tardia?.error && ehErroTransitorioDeSessao(tardia.error)) {
                  erroTransitorioNoBootRef.current = true;
                  return;
                }
                if (deveLimparSessaoAusenteNoBoot(tardia?.error)) {
                  limparSessaoAusenteNoBoot();
                }
                return;
              }
              if (activeUserIdRef.current) return;
              const contaAnteriorNoAparelho = lerContaDoAparelho();
              if (
                contaAnteriorNoAparelho &&
                contaAnteriorNoAparelho !== sessaoTardia.user.id
              ) {
                limparDadosDaContaAnterior(
                  contaAnteriorNoAparelho,
                  sessaoTardia.user.id,
                );
              }
              contaDoCacheNoBootRef.current = null;
              erroTransitorioNoBootRef.current = false;
              registrarContaNoAparelho(sessaoTardia.user.id);
              console.log(
                "[Auth] Applying late session (arrived after boot timeout).",
              );
              activeUserIdRef.current = sessaoTardia.user.id;
              setSession(sessaoTardia);
              setUser(sessaoTardia.user);
              setAdminStatus("unknown");
              void fetchProfile(sessaoTardia.user).catch(() => {});
              void checkAdmin(sessaoTardia.user).catch(() => {});

              // R-1 (laudo varredura 01/09): até aqui a sessão tardia era
              // aplicada SEM validação no servidor — o token revogado durante
              // um boot lento ficava "logado" para sempre (o estado do
              // cliente mentia; o servidor seguia protegido por RLS). A
              // MESMA verificação do caminho normal (ramo de `initSes`
              // abaixo) roda aqui em background, sem bloquear o boot: os
              // MESMOS critérios de invalidez definitiva, o MESMO respeito
              // à CONTA-02 (falha de rede não desloga) e à CONTA-02b (429
              // idem). Diferença necessária: a validação pode resolver
              // DEPOIS de um login novo (o listener aplicou outro usuário
              // enquanto ela ia no caminho) — o guarda de
              // `activeUserIdRef` abaixo garante que só a sessão validada é
              // que pode ser deslogada, nunca o usuário ativo.
              void (async () => {
                try {
                  const {
                    data: { user: verifiedUser },
                    error: verifyError,
                  } = await aguardarComPrazo(
                    supabase.auth.getUser(),
                    PRAZO_LEITURA_PERFIL_E_CONTA_MS,
                    () =>
                      erroDeConsultaSemResposta(
                        "Verificação da sessão tardia sem resposta no prazo.",
                      ),
                  );

                  const sessaoSegueAtiva =
                    activeUserIdRef.current === sessaoTardia.user.id;

                  if (verifyError) {
                    console.error(
                      "[Auth] Late session verification failed:",
                      verifyError.message,
                    );

                    const isDefinitivelyInvalid =
                      verifyError.status === 403 ||
                      verifyError.message.includes("not found") ||
                      verifyError.message.includes("Invalid token");

                    if (isDefinitivelyInvalid && sessaoSegueAtiva) {
                      console.warn(
                        "[Auth] Stale/Invalid late session detected. Forcing signOut.",
                      );
                      await encerrarSessaoLocalDoBoot(sessaoTardia.user.id);
                      return;
                    }

                    // CONTA-02/CONTA-02b: falha de rede ou rate limit não
                    // provam invalidez — mantém a sessão em tela, como o
                    // caminho normal faz (mesma classificação estrutural da
                    // SDK; ver o comentário longo do caminho normal abaixo).
                    const isRateLimited =
                      isAuthApiError(verifyError) && verifyError.status === 429;

                    if (
                      isAuthRetryableFetchError(verifyError) ||
                      isRateLimited
                    ) {
                      console.warn(
                        "[Auth] Late session verification inconclusive (network/server error or rate limited). Keeping cached session.",
                      );
                      return;
                    }

                    // Erro de outra natureza, sem 403/"not found"/"Invalid
                    // token": não há prova de invalidez — não desloga.
                    // DIVERGÊNCIA DELIBERADA do caminho normal (ressalva da
                    // revisão da onda 2): lá, erro desconhecido cai no else
                    // e desloga; aqui fica a sessão em tela. O caminho tardio
                    // é o MAIS conservador dos dois — errar para o lado de
                    // manter (RLS do servidor protege o que importa), nunca
                    // derrubar o usuário por uma resposta que não provou
                    // nada.
                    return;
                  }

                  if (verifiedUser) {
                    // Sessão confirmada: atualiza o user (metadados frescos),
                    // como o caminho normal faz.
                    if (sessaoSegueAtiva) {
                      setUser(verifiedUser);
                    }
                  } else if (sessaoSegueAtiva) {
                    // O servidor respondeu que não há user para esta sessão.
                    await encerrarSessaoLocalDoBoot(sessaoTardia.user.id);
                  }
                } catch (err) {
                  if (ehConsultaSemResposta(err)) {
                    console.warn(
                      "[Auth] Late session verification timed out. Keeping cached session.",
                    );
                    return;
                  }
                  console.error("[Auth] Late session verify exception:", err);
                }
              })();
            })
            .catch((erroTardio) => {
              erroTransitorioNoBootRef.current = true;
              if (!aguardandoLinkRef.current) return;
              if (ehErroTransitorioDeRecuperacao(erroTardio)) {
                marcarErroDeRedeNaRecuperacao();
              } else {
                definirModoRecuperacao(false);
                setErroDoLinkNoEndereco("recuperacao");
              }
            });
          setLoading(false);
          isFirstMount.current = false;
          return;
        }

        const initSes = sessionRes.data?.session;
        console.log("[Auth] getSession result:", !!initSes);

        if (aguardandoLinkRef.current) {
          if (
            initSes &&
            sessaoPertenceAoLinkDeRecuperacao(
              initSes,
              "INITIAL_SESSION",
              linkDeRecuperacaoRef.current,
              sessaoAnteriorDoCacheRef.current,
            )
          ) {
            const contaCacheAnterior =
              sessaoAnteriorDoCacheRef.current?.userId ?? null;
            concluirValidacaoDoLink(initSes);
            if (contaCacheAnterior && contaCacheAnterior !== initSes.user.id) {
              adminConfirmadoRef.current = null;
              setAdminVerificacaoFalhou(false);
              limparDadosDaContaAnterior(contaCacheAnterior, initSes.user.id);
            }
          } else {
            if (sessionRes.error) {
              if (ehErroTransitorioDeRecuperacao(sessionRes.error)) {
                marcarErroDeRedeNaRecuperacao();
              } else {
                definirModoRecuperacao(false);
                setErroDoLinkNoEndereco("recuperacao");
              }
            } else if (
              !initSes &&
              !linkDeRecuperacaoRef.current?.temCredenciais &&
              sessaoAnteriorDoCacheRef.current === null
            ) {
              limparTemporizadorDeValidacaoDoLink();
              aguardandoLinkRef.current = false;
              linkDeRecuperacaoRef.current = null;
              estadoDaRecuperacaoRef.current = "pronta";
              setEstadoDaRecuperacao("pronta");
            }
            setLoading(false);
            isFirstMount.current = false;
            return;
          }
        }

        if (initSes) {
          isVerifying.current = true;
          const contaAnteriorNoAparelho = lerContaDoAparelho();
          if (
            contaAnteriorNoAparelho &&
            contaAnteriorNoAparelho !== initSes.user.id
          ) {
            limparDadosDaContaAnterior(
              contaAnteriorNoAparelho,
              initSes.user.id,
            );
          }
          contaDoCacheNoBootRef.current = null;
          erroTransitorioNoBootRef.current = false;
          registrarContaNoAparelho(initSes.user.id);

          // Immediately hydrate session state to avoid UI loading hangs
          setSession(initSes);
          setUser(initSes.user);
          activeUserIdRef.current = initSes.user.id;
          setLoading(false);

          // Run validation and profile/admin updates non-blockingly in the background
          (async () => {
            try {
              const {
                data: { user: verifiedUser },
                error: verifyError,
              } = await aguardarComPrazo(
                supabase.auth.getUser(),
                PRAZO_LEITURA_PERFIL_E_CONTA_MS,
                () =>
                  erroDeConsultaSemResposta(
                    "Verificação da sessão no boot sem resposta no prazo.",
                  ),
              );

              // A resposta é da conta que abriu o boot (`initSes`). Se a
              // pessoa saiu ou entrou em outra conta enquanto ela vinha, é
              // velha: reaplicá-la traria a conta anterior de volta (ou o
              // `signOut` abaixo derrubaria a nova). Mesma guarda de
              // `fetchProfile`/`checkAdmin`.
              if (activeUserIdRef.current !== initSes.user.id) return;

              if (verifyError) {
                console.error(
                  "[Auth] Session verification failed:",
                  verifyError.message,
                );

                const isDefinitivelyInvalid =
                  verifyError.status === 403 ||
                  verifyError.message.includes("not found") ||
                  verifyError.message.includes("Invalid token");

                if (isDefinitivelyInvalid) {
                  console.warn(
                    "[Auth] Stale/Invalid session detected. Forcing signOut.",
                  );
                  await encerrarSessaoLocalDoBoot(initSes.user.id);
                  return;
                }

                // CONTA-02 (auditoria de 26/08/2026) — `verifyError` que NÃO
                // é comprovadamente inválido não pode terminar deslogando.
                // `AuthRetryableFetchError` é o que o @supabase/auth-js
                // lança para QUALQUER falha de rede ou status 5xx
                // (node_modules/@supabase/auth-js/dist/module/lib/fetch.js:
                // 18-32: handleError() cobre `!looksLikeFetchResponse`
                // — rede/CORS — e a lista NETWORK_ERROR_CODES de 500 a 530)
                // — classificação ESTRUTURAL da própria SDK (o nome/classe
                // do erro), não uma lista de strings nova que quebra se o
                // servidor mudar a frase amanhã. Falha ao VERIFICAR não é
                // prova de invalidez: o boot já hidratou sessão/usuário a
                // partir do cache local (linhas acima), e não tocar em nada
                // aqui — nem `signOut()`, nem `activeUserIdRef`, nem
                // `setSession`/`setUser` — é o que preserva carrinho, vistos
                // recentemente, comparados e CEP de frete até a próxima
                // tentativa (próximo boot ou evento do listener). Isto
                // também cobre o caso OFFLINE: `supabase.auth.signOut()`
                // devolve erro de rede SEM chamar `_removeSession()` (ver
                // GoTrueClient.js:3357-3376 — só limpa a sessão local se o
                // servidor confirmou, ou se o erro foi 404/401/403), então a
                // pessoa continua logada; ao NÃO entrar mais no `else` de
                // `if (verifiedUser)` abaixo para este erro,
                // `activeUserIdRef.current` também não é zerado por engano,
                // e o estado não fica desencontrado do que a UI mostra.
                //
                // CONTA-02b (auditoria de 26/08/2026) — 429 (rate limit) NÃO
                // cai em nenhum dos dois ramos acima: não é 403/"not
                // found"/"Invalid token" (não é `isDefinitivelyInvalid`), e
                // não está em `NETWORK_ERROR_CODES` (500-504, 520-530 —
                // node_modules/@supabase/auth-js/dist/module/lib/fetch.js:
                // 21-32), então o SDK lança `AuthApiError(429)`, não
                // `AuthRetryableFetchError`. Sem este ramo, o mesmo `else`
                // de `if (verifiedUser)` chamava `signOut()` para "estou
                // sendo limitado por excesso de chamadas" — gatilho real:
                // várias abas ou recargas rápidas contra `GET /user`. Mesma
                // classificação ESTRUTURAL (`isAuthApiError` +
                // `.status`, node_modules/@supabase/auth-js/dist/module/
                // lib/errors.js:41-50), mesmo princípio: não consigo
                // verificar não pode significar sessão inválida.
                const isRateLimited =
                  isAuthApiError(verifyError) && verifyError.status === 429;

                if (isAuthRetryableFetchError(verifyError) || isRateLimited) {
                  console.warn(
                    "[Auth] Session verification inconclusive (network/server error or rate limited). Keeping cached session.",
                  );
                  return;
                }
              }

              if (verifiedUser) {
                setSession(initSes);
                setUser(verifiedUser);
                activeUserIdRef.current = verifiedUser.id;
                fetchProfile(verifiedUser).catch((err: Error) =>
                  console.error("[Auth] init fetchProfile error:", err),
                );
                checkAdmin(verifiedUser).catch((err: Error) =>
                  console.error("[Auth] init checkAdmin error:", err),
                );
              } else {
                await encerrarSessaoLocalDoBoot(initSes.user.id);
              }
            } catch (err) {
              if (ehConsultaSemResposta(err)) {
                console.warn(
                  "[Auth] Session verification timed out. Keeping cached session.",
                );
                return;
              }
              console.error("[Auth] Background verify exception:", err);
            } finally {
              isVerifying.current = false;
              isFirstMount.current = false;
            }
          })();
        } else {
          if (sessionRes.error && ehErroTransitorioDeSessao(sessionRes.error)) {
            erroTransitorioNoBootRef.current = true;
          } else if (deveLimparSessaoAusenteNoBoot(sessionRes.error)) {
            limparSessaoAusenteNoBoot();
          } else if (!activeUserIdRef.current) {
            setSession(null);
            setUser(null);
            activeUserIdRef.current = null;
            setAdminStatus("not-admin");
          }
          setLoading(false);
          isFirstMount.current = false;
        }
      } catch (err) {
        erroTransitorioNoBootRef.current = true;
        console.error("[Auth] initAuth error:", err);
        if (aguardandoLinkRef.current) {
          if (ehErroTransitorioDeRecuperacao(err)) {
            marcarErroDeRedeNaRecuperacao();
          } else {
            definirModoRecuperacao(false);
            setErroDoLinkNoEndereco("recuperacao");
          }
        }
        setLoading(false);
        isFirstMount.current = false;
      }
    };
    initAuth();

    // Consolidated session listener for subsequent changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log("[Auth] State change event:", event, !!session);

      // Enquanto aguardamos o link de recuperação da URL validar, eventos de
      // outra conta em cache, renovação de fundo ou saída anterior não podem
      // hidratar conta errada nem derrubar o modo de troca.
      let contaCacheAnteriorDaRecuperacao: string | null = null;
      if (aguardandoLinkRef.current) {
        if (event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") {
          return;
        }
        if (
          !sessaoPertenceAoLinkDeRecuperacao(
            session,
            event,
            linkDeRecuperacaoRef.current,
            sessaoAnteriorDoCacheRef.current,
          )
        ) {
          return;
        }
        contaCacheAnteriorDaRecuperacao =
          sessaoAnteriorDoCacheRef.current?.userId ?? null;
        if (session) {
          concluirValidacaoDoLink(session);
        }
      }

      // Guard: If we are already verifying in initAuth, don't let INITIAL_SESSION or redundant events override
      if (isVerifying.current && event === "INITIAL_SESSION") {
        console.log(
          "[Auth] Guarded: Verifying in progress, ignoring INITIAL_SESSION duplicate.",
        );
        return;
      }

      if (event === "INITIAL_SESSION" && !session) {
        if (deveLimparSessaoAusenteNoBoot(null)) {
          limparSessaoAusenteNoBoot();
          return;
        }
        // Offline / falha transitória com sessão guardada no aparelho: mantém
        // a sessão em cache intacta (inclusive `activeUserIdRef`, `profile` e
        // `adminStatus`) até a renovação ou resposta definitiva.
        if (activeUserIdRef.current !== null) {
          return;
        }
      }

      const currentUserId = session?.user?.id || null;
      const previousUserId =
        activeUserIdRef.current ?? contaCacheAnteriorDaRecuperacao;
      activeUserIdRef.current = currentUserId;
      if (currentUserId) {
        erroTransitorioNoBootRef.current = false;
        contaDoCacheNoBootRef.current = null;
      }
      if (event === "SIGNED_OUT") {
        contaDoCacheNoBootRef.current = null;
        erroTransitorioNoBootRef.current = false;
        encerramentosDaSessaoRef.current++;
        destinoGooglePendenteRef.current = null;
      }
      // Outra pessoa (ou ninguém) no lugar: a confirmação de admin era da
      // anterior. Quem voltar depois entra como primeiro login.
      if (
        previousUserId !== currentUserId ||
        contaCacheAnteriorDaRecuperacao !== null
      ) {
        if (previousUserId !== currentUserId) {
          adminConfirmadoRef.current = null;
          setAdminVerificacaoFalhou(false);
        }
        // Pessoa nova na tela (ou sessão recém-hidratada após link de
        // recuperação) e a pergunta "ela é dona?" ainda nem saiu:
        // "ainda não sei", não "não é dona" (o "not-admin" que ficava aqui é o
        // da visitante/da conta anterior). Sem isto, a janela entre a tela de
        // carregamento sair (2,5 s) e o fim do limite da pergunta (3 s)
        // expulsava a lojista de internet ruim com "Acesso restrito". O
        // `checkAdmin` logo abaixo sempre decide em seguida; o atalho do
        // aparelho (um "false" real gravado antes) volta a "not-admin" na hora.
        if (currentUserId) setAdminStatus("unknown");
      }

      // admin_cache-17 — troca de conta na MESMA aba sem passar por
      // SIGNED_OUT explícito (ex.: sessão expira e outra pessoa loga em
      // seguida no mesmo tablet de balcão) também precisa zerar os caches de
      // admin; sem isto, o caso coberto por `clearLocalUserData()` no
      // SIGNED_OUT (abaixo) não pegaria essa troca direta uid→uid.
      // L10 — entrar numa conta (visitante → conta, ou troca direta A → B
      // sem SIGNED_OUT) esquece o rastreio de convidado da aba. Só quando o
      // usuário MUDA: o SIGNED_IN que o navegador reemite ao voltar à aba,
      // com o mesmo usuário, não pode apagar a consulta em andamento.
      if (
        event === "SIGNED_IN" &&
        currentUserId &&
        previousUserId !== currentUserId
      ) {
        esquecerRastreioDeConvidado();
        // Caça 27/11/2026: o pedido de visitante que ficou sem resposta (nome,
        // WhatsApp e endereço dela, para o "Tentar de novo") também é da aba
        // de antes — a conta que entra nunca o vê. O checkout confere o dono
        // na leitura; isto o tira do aparelho já na entrada.
        limparPedidoSemResposta();
      }

      const contaAnteriorParaLimpar = previousUserId ?? lerContaDoAparelho();
      if (
        contaAnteriorParaLimpar &&
        currentUserId &&
        contaAnteriorParaLimpar !== currentUserId
      ) {
        // `user` vira a nova conta já neste evento; o perfil e dados locais da
        // anterior saem junto para que a conta nova nunca herde nada dela.
        limparDadosDaContaAnterior(contaAnteriorParaLimpar, currentUserId);
      }
      if (currentUserId) {
        registrarContaNoAparelho(currentUserId);
      }

      // Only set loading screen for explicit critical transitions (login/logout).
      // Do not block UI on background events (such as TOKEN_REFRESHED) or initial load recovery.
      // A transition is critical only if the auth state has actually changed for a different user.
      const isCriticalTransition =
        (event === "SIGNED_IN" || event === "SIGNED_OUT") &&
        !isFirstMount.current &&
        previousUserId !== currentUserId;

      if (isCriticalTransition) {
        setLoading(true);
      }

      setSession((prev) => {
        if (event === "INITIAL_SESSION" && !session && prev) return prev;
        if (event === "INITIAL_SESSION" && prev?.user?.id === session?.user?.id)
          return prev;
        return session;
      });

      setUser((prev) => {
        if (!session) return prev && event === "INITIAL_SESSION" ? prev : null;
        // PREVENT INFINITE EFFECT LOOPS: cada evento traz um objeto novo, então
        // só se troca o `user` quando a conta ou o e-mail mudou de verdade (a
        // loja corrigiu o e-mail, ou a cliente confirmou a troca em outro
        // aparelho: "Minha conta" não pode seguir mostrando o endereço velho).
        if (
          prev?.id === session?.user?.id &&
          prev?.email === session?.user?.email
        )
          return prev;
        return session.user;
      });

      if (event === "PASSWORD_RECOVERY") {
        console.log("[Auth] Recovery event detected");
        limparTemporizadorDeValidacaoDoLink();
        aguardandoLinkRef.current = false;
        linkDeRecuperacaoRef.current = null;
        sessaoAnteriorDoCacheRef.current = null;
        contaDaRecuperacaoRef.current = currentUserId;
        estadoDaRecuperacaoRef.current = "pronta";
        setEstadoDaRecuperacao("pronta");
        // Link aberto agora: marca de novo, com a validade recomeçando (vale
        // também para quem já estava no modo e abriu um link mais novo).
        iniciarRecuperacao(currentUserId);
        setIsPasswordRecovery(true);
      } else if (
        event === "SIGNED_OUT" ||
        ((contaDaRecuperacaoRef.current ?? previousUserId) !== null &&
          (contaDaRecuperacaoRef.current ?? previousUserId) !== currentUserId)
      ) {
        definirModoRecuperacao(false);
      } else if (currentUserId && contaDaRecuperacaoRef.current === null) {
        // Também vincula o modo iniciado pelo endereço antes do evento recovery.
        contaDaRecuperacaoRef.current = currentUserId;
        vincularRecuperacao(currentUserId);
      }

      if (session?.user) {
        // O CPF MORA NA CONTA (23/09/2026): retomada do pendente de
        // cadastro (ver src/lib/cpf-pendente-do-cadastro.ts) — SÓ em
        // SIGNED_IN/INITIAL_SESSION (nunca em TOKEN_REFRESHED ou outro
        // evento de fundo), em QUALQUER aba, sem depender de estado da
        // aba do cadastro. Em segundo plano: nunca atrasa o boot nem o
        // login. O dedupe de "SIGNED_IN + INITIAL_SESSION quase
        // simultâneos" mora DENTRO de `retomarCpfPendente` (flag em
        // voo) — não precisa de guarda extra aqui.
        if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
          void retomarCpfPendente({
            userId: session.user.id,
            email: session.user.email ?? "",
          })
            .then((resultado) => {
              if (resultado === "falhou") {
                toast.error(
                  "Não foi possível salvar o CPF do cadastro. Informe-o em Perfil > Segurança e conta.",
                );
              }
            })
            .catch(() => {});
        }
        if (isCriticalTransition) {
          // For SIGNED_IN, race checkAdmin and fetchProfile against a 2.5-second timeout to unblock loading state
          try {
            const verifyPromise = Promise.all([
              fetchProfile(session.user).catch((err: Error) =>
                console.error("[Auth] event fetchProfile error:", err),
              ),
              checkAdmin(session.user).catch((err: Error) =>
                console.error("[Auth] background checkAdmin error:", err),
              ),
            ]);
            const timeoutPromise = new Promise((resolve) =>
              setTimeout(() => resolve("timeout"), 2500),
            );

            const raceResult = await Promise.race([
              verifyPromise,
              timeoutPromise,
            ]);
            if (raceResult === "timeout") {
              console.warn(
                "[Auth] SIGNED_IN verification process timed out (2.5s). Unblocking UI.",
              );
            }
          } catch (err) {
            console.error("[Auth] SIGNED_IN verification error:", err);
          } finally {
            setLoading(false);
          }
        } else {
          // Non-critical background event or first mount hydration
          Promise.all([
            fetchProfile(session.user).catch((err: Error) =>
              console.error("[Auth] event fetchProfile error:", err),
            ),
            checkAdmin(session.user).catch((err: Error) =>
              console.error("[Auth] background checkAdmin error:", err),
            ),
          ]).catch((err) =>
            console.error("[Auth] background operations error:", err),
          );
        }
      } else {
        setProfile(null);
        setAdminStatus("not-admin");
        setAdminVerificacaoFalhou(false);
        if (event === "SIGNED_OUT") {
          destinoGooglePendenteRef.current = null;
          clearLocalUserData();
        }
        if (isCriticalTransition) {
          setLoading(false);
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [
    concluirValidacaoDoLink,
    definirModoRecuperacao,
    fetchProfile,
    limparDadosDaContaAnterior,
    limparTemporizadorDeValidacaoDoLink,
    marcarErroDeRedeNaRecuperacao,
  ]);

  const signUp = useCallback(
    async (
      email: string,
      senha: string,
      fullName: string,
      phone: string,
      cpf?: string,
    ): Promise<boolean> => {
      // O CPF MORA NA CONTA (23/09/2026): CPF NUNCA vai em `options.data`
      // (user_metadata) — user_metadata é visível no JWT e não passa pela
      // validação de dígito verificador nem pelo `REVOKE` de `set_my_cpf`.
      // O caminho único é a RPC `set_my_cpf` (via `gravarCpfDaConta`),
      // chamada abaixo quando o `signUp` já devolve sessão, ou guardada
      // como PENDENTE (`salvarPendente`) quando a confirmação por e-mail
      // ainda vai acontecer — ver `src/lib/cpf-pendente-do-cadastro.ts`
      // para o porquê (link de confirmação abre aba nova no Android).
      const encerramentosNoInicio = encerramentosDaSessaoRef.current;
      let resposta: Awaited<ReturnType<typeof supabase.auth.signUp>>;
      try {
        resposta = await comPrazoDeAutenticacao(
          supabase.auth.signUp({
            email,
            password: senha,
            options: {
              emailRedirectTo: window.location.origin,
              data: {
                full_name: fullName,
                phone: phone,
              },
            },
          }),
          MENSAGEM_CADASTRO_SEM_RESPOSTA,
        );
      } catch (erroDeRede) {
        if (!ehConsultaSemResposta(erroDeRede)) throw erroDeRede;
        // O servidor pode ter criado a conta: a frase manda conferir antes de
        // repetir. O CPF pendente não é guardado (não há `user.id` sem resposta).
        console.error("[Auth] Cadastro sem resposta no prazo.");
        toast.error(MENSAGEM_CADASTRO_SEM_RESPOSTA);
        return false;
      }
      const { data, error } = resposta;
      if (error) {
        // Tradução por CAUSA verificada na doc oficial do Supabase Auth
        // (https://supabase.com/docs/guides/auth/debugging/error-codes):
        // `user_already_exists`/`email_exists` e `weak_password` têm causa
        // única, e o limite de envio (429) não distingue conta existente de
        // inexistente — nenhum dos três reabre enumeração. O que não bate em
        // nenhum caso conhecido (validação de parâmetro, provedor
        // desabilitado, rede) fica genérico: melhor honesto do que presumido.
        console.error(
          "[Auth] Erro ao cadastrar:",
          semEnderecoDeEmail(error.message),
        );
        const falhaDeEnvio = falhaDeEnvioDeEmail(error);
        let message = "Não foi possível concluir o cadastro. Tente novamente.";
        if (
          error.code === "email_exists" ||
          error.code === "user_already_exists" ||
          error.message?.includes("already registered")
        ) {
          message =
            "Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.";
        } else if (error.code === "weak_password") {
          message =
            // NÃO prescrever "mais caracteres": o `weak_password` do
            // @supabase/auth-js tem TRÊS causas (lib/types.d.ts:138 —
            // `["length", "characters", "pwned"]`), e em duas delas acrescentar
            // caracteres falha de novo. `characters` pede outra CLASSE de
            // caractere; `pwned` é senha vazada, e uma de 40 caracteres reprova
            // igual. Prescrever a correção de uma causa para as três é o mesmo
            // defeito que este lote existe para matar: a tela nomeando um
            // conserto que não conserta.
            "Senha muito fraca. Escolha outra senha.";
        } else if (erroDeSenhaLongaDoServidor(error)) {
          // Senha com mais de 72 BYTES (o teto do bcrypt no GoTrue). A tela já
          // confere antes de enviar; esta é a rede de segurança. Só vale com a
          // MENSAGEM do teto: o `validation_failed` em si segue de fora (ver
          // abaixo) e este caso não revela se há conta (a conferência de
          // senha roda antes de olhar o e-mail).
          message = MENSAGEM_SENHA_LONGA;
        } else if (error.code === "email_address_invalid") {
          // E-mail digitado errado ("maria@gmial"): causa única e que não
          // revela se há conta. `validation_failed` fica de fora de
          // propósito — é um 400 amplo que cobre outros parâmetros.
          message = "Confira o e-mail: ele parece ter um erro de digitação.";
        } else if (falhaDeEnvio === "loja_sem_envio") {
          // A loja não manda o e-mail de confirmação (ver
          // `@/lib/falha-de-envio-de-email`): repetir não conserta. O Google
          // não depende do e-mail da loja e o botão está nesta tela.
          message = mensagemComCadastroPeloGoogle(
            MENSAGEM_CADASTRO_LOJA_SEM_ENVIO,
          );
        } else if (falhaDeEnvio === "envio_da_loja_falhou") {
          // O gancho de e-mail da loja falhou: pode passar sozinho, e o
          // Google também não depende dele.
          message = mensagemComCadastroPeloGoogle(
            MENSAGEM_CADASTRO_ENVIO_DA_LOJA_FALHOU,
          );
        } else if (falhaDeEnvio === "limite_da_loja") {
          // Limite do projeto inteiro: pode ser a 1ª tentativa da cliente.
          message = MENSAGEM_LIMITE_DE_EMAIL_DA_LOJA;
        } else if (error.status === 429) {
          message = "Muitas tentativas. Tente novamente em alguns minutos.";
        }
        toast.error(message);
        return false;
      }

      // CPF é OPCIONAL no cadastro — só entra em jogo se a pessoa
      // preencheu (e o campo já foi validado na tela antes de chegar
      // aqui; `cpfValido` de novo é defesa em profundidade, não a régua
      // principal).
      if (cpf && cpfValido(cpf)) {
        if (data.session && data.user) {
          // Sessão IMEDIATA (confirmação por e-mail desligada, ou conta
          // já confirmada por outro caminho) — grava na hora, mesma RPC
          // que o perfil e o checkout usam.
          const resultado = await gravarCpfDaConta(cpf, data.user.id);
          if (!resultado.ok) {
            toast.error(
              resultado.motivo === "conta_trocada"
                ? mensagemFalhaCpf(resultado.motivo)
                : "Cadastro concluído, mas não foi possível salvar o CPF agora. Você pode informá-lo depois em Perfil > Segurança e conta.",
            );
          }
        } else if (
          data.user &&
          encerramentosNoInicio === encerramentosDaSessaoRef.current
        ) {
          // SEM sessão (caso normal: confirmação por e-mail pendente) —
          // guarda o pendente; a retomada acontece no listener de
          // `onAuthStateChange` abaixo, em QUALQUER aba que a pessoa
          // confirmar o e-mail.
          const salvou = salvarPendente({
            userId: data.user.id,
            email,
            cpf,
          });
          if (!salvou) {
            toast.error(
              "Cadastro concluído, mas não foi possível guardar o CPF neste aparelho. Você pode informá-lo depois em Perfil > Segurança e conta ou no checkout.",
            );
          }
        }
      }

      return true;
    },
    [],
  );

  const loginComGoogle = useCallback(async (): Promise<boolean> => {
    try {
      const redirectTo = guardarDestinoGoogle();
      const { error } = await comPrazoDeAutenticacao(
        supabase.auth.signInWithOAuth({
          provider: "google",
          // select_account: o Google mostra a lista de contas, em vez de
          // entrar direto na que o navegador ainda mantém (aparelho comum).
          options: { redirectTo, queryParams: { prompt: "select_account" } },
        }),
        MENSAGEM_LOGIN_SEM_RESPOSTA,
      );
      if (!error) return true;
    } catch {
      /* Mensagem fixa na tela; não registra dados do provedor. */
    }
    esquecerDestinoGoogle();
    return false;
  }, []);

  const entrarComPasskey = useCallback(async (): Promise<{
    ok: boolean;
    mensagem?: string;
  }> => {
    try {
      const authPasskey = passkeyAuthDe(supabase.auth);
      if (typeof authPasskey.signInWithPasskey !== "function") {
        return {
          ok: false,
          mensagem: mensagemDoErroDePasskey({
            code: "webauthn_not_supported",
          }),
        };
      }
      const { error } = await comPrazoDeAutenticacao(
        Promise.resolve(authPasskey.signInWithPasskey()),
        MENSAGEM_PASSKEY_ENTRAR_SEM_RESPOSTA,
        PRAZO_DA_CERIMONIA_DE_PASSKEY_MS,
      );
      if (error) {
        return { ok: false, mensagem: mensagemDoErroDePasskey(error) };
      }
      // A sessão entra pelo onAuthStateChange já existente; nunca oferecer
      // cadastrar passkey de novo após entrar por passkey.
      return { ok: true };
    } catch (erro) {
      if (ehConsultaSemResposta(erro)) {
        console.error("[Auth] Entrada com passkey sem resposta no prazo.");
        return { ok: false, mensagem: MENSAGEM_PASSKEY_ENTRAR_SEM_RESPOSTA };
      }
      return { ok: false, mensagem: mensagemDoErroDePasskey(erro) };
    }
  }, []);

  const cadastrarPasskey = useCallback(async (): Promise<{
    ok: boolean;
    mensagem?: string;
  }> => {
    const contaNoInicio = activeUserIdRef.current;
    if (!contaNoInicio) {
      return {
        ok: false,
        mensagem:
          "Entre na sua conta antes de cadastrar a digital ou o rosto neste aparelho.",
      };
    }
    try {
      const authPasskey = passkeyAuthDe(supabase.auth);
      if (typeof authPasskey.registerPasskey !== "function") {
        return {
          ok: false,
          mensagem: mensagemDoErroDePasskey({
            code: "webauthn_not_supported",
          }),
        };
      }
      const { error } = await comPrazoDeAutenticacao(
        Promise.resolve(authPasskey.registerPasskey()),
        MENSAGEM_PASSKEY_CADASTRAR_SEM_RESPOSTA,
        PRAZO_DA_CERIMONIA_DE_PASSKEY_MS,
      );
      if (activeUserIdRef.current !== contaNoInicio) {
        return {
          ok: false,
          mensagem:
            "A conta ativa mudou durante o cadastro. Confira sua conta antes de tentar de novo.",
        };
      }
      if (error) {
        return { ok: false, mensagem: mensagemDoErroDePasskey(error) };
      }
      return { ok: true };
    } catch (erro) {
      if (ehConsultaSemResposta(erro)) {
        console.error("[Auth] Cadastro de passkey sem resposta no prazo.");
        return {
          ok: false,
          mensagem: MENSAGEM_PASSKEY_CADASTRAR_SEM_RESPOSTA,
        };
      }
      return { ok: false, mensagem: mensagemDoErroDePasskey(erro) };
    }
  }, []);

  const login = useCallback(
    async (
      email: string,
      senha: string,
      audience: LoginAudience,
    ): Promise<{ success: boolean; error?: AuthError; message?: string }> => {
      let resposta: Awaited<
        ReturnType<typeof supabase.auth.signInWithPassword>
      >;
      const entrarCom = (password: string) =>
        comPrazoDeAutenticacao(
          supabase.auth.signInWithPassword({ email, password }),
          MENSAGEM_LOGIN_SEM_RESPOSTA,
        );
      try {
        // 1ª tentativa: a senha EXATAMENTE como veio (quem tem espaço de
        // verdade na senha entra aqui, sem passar pela 2ª).
        resposta = await entrarCom(senha);
        // 2ª tentativa, UMA só: a senha provisória chega por WhatsApp e a
        // colagem costuma deixar espaço ou quebra de linha nas pontas. Só se a
        // 1ª voltou "credenciais inválidas" (nunca conta banida, e-mail não
        // confirmado, 429 ou erro de servidor, que não dependem da senha) e a
        // senha aparada difere e não é vazia. Nunca há 3ª chamada. O aparo é só
        // de LOGIN: cadastro e troca de senha seguem gravando a senha crua.
        // Sem contador de tentativas no cliente; o limite é o do GoTrue, por IP.
        const aparada = senha.trim();
        if (
          resposta.error &&
          (resposta.error.code === "invalid_credentials" ||
            resposta.error.message?.includes("Invalid login credentials")) &&
          aparada !== senha &&
          aparada !== ""
        ) {
          resposta = await entrarCom(aparada);
        }
      } catch (erroDeRede) {
        if (!ehConsultaSemResposta(erroDeRede)) {
          if (audience === "admin") throw erroDeRede;
          return { success: false, message: MENSAGEM_ERRO_LOGIN_GENERICA };
        }
        // Sem `error`: não há causa do servidor para traduzir, e as telas não
        // podem cair em "senha incorreta" nem em "e-mail não confirmado". Elas
        // mostram `message` quando `error` não vem (AuthView, AdminLoginView).
        // Uma sessão que chegue depois pelo `onAuthStateChange` é aceitável.
        console.error("[Auth] Entrar sem resposta no prazo.");
        return { success: false, message: MENSAGEM_LOGIN_SEM_RESPOSTA };
      }
      const { error } = resposta;
      if (error) {
        // O erro de login aparece UMA vez, na faixa da própria tela (AuthView e
        // AdminLoginView mostram a faixa): o toast que existia aqui repetia a
        // mesma frase por cima dela. A frase traduzida segue sendo calculada
        // aqui e volta em `message`, junto do `error` inteiro.
        //
        // Mesma tradução por causa de AuthView.tsx (handleSubmit, ramo de
        // erro de login) — a frase calculada aqui (`message`) e a da faixa da
        // tela precisam concordar, senão a mesma causa ganha duas frases. A
        // ORDEM importa: o Supabase devolve status 400 tanto
        // para "Invalid login credentials" quanto para "Email not
        // confirmed" quanto para "User is banned" (conferido na fonte do
        // GoTrue), então os casos de e-mail não confirmado e de conta
        // banida têm que ser checados ANTES do 400 genérico — checados
        // depois nunca são alcançados.
        console.error("[Auth] Erro ao entrar:", error.message);
        // A1-fix2/A1-fix3 — o ramo genérico escolhe a frase pela AUDIÊNCIA
        // de quem chamou (ver comentário de
        // `MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA` em `@/lib/mensagens-auth.ts`,
        // não mais aqui — A1-fix4 moveu as duas constantes). `audience` é
        // OBRIGATÓRIO (sem default): AdminLoginView.tsx passa `"admin"`;
        // AuthView.tsx (cliente) passa `"customer"` explicitamente.
        let message =
          audience === "admin"
            ? MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA
            : mensagemComDicaGoogle(MENSAGEM_ERRO_LOGIN_GENERICA);
        if (
          error.code === "email_not_confirmed" ||
          error.message?.includes("Email not confirmed")
        ) {
          message =
            "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada.";
        } else if (
          error.code === "user_banned" ||
          error.message?.includes("User is banned")
        ) {
          // A1-fix3 (achado BLOQUEANTE) — PRECISA vir antes do `else if
          // (error.status === 400 ...)` abaixo. `user_banned` é HTTP 400
          // (conferido na fonte do GoTrue, ver comentário de
          // `MENSAGEM_ERRO_LOGIN_GENERICA` em `@/lib/mensagens-auth.ts`, não
          // mais aqui — A1-fix4 moveu a constante); sem este ramo explícito,
          // o `status === 400` genérico capturava `user_banned` e a pessoa
          // com a SENHA CERTA lia "E-mail ou senha incorretos" para sempre.
          // `message` fica a genérica-por-audiência já atribuída acima —
          // decisão tomada, não reabrir: o GoTrue já devolve `code:
          // "user_banned"` no corpo da resposta (visível nas ferramentas do
          // navegador), então a fronteira do vazamento é a API, não a tela.
        } else if (
          error.status === 400 ||
          error.message?.includes("Invalid login credentials")
        ) {
          message =
            audience === "customer"
              ? mensagemComDicaGoogle(MENSAGEM_CREDENCIAIS_CLIENTE)
              : "E-mail ou senha incorretos. Verifique suas credenciais.";
        } else if (error.status === 429) {
          // Verificado na doc oficial: o limite de login (token grant) é POR
          // ENDEREÇO IP, não por usuário — não revela se a conta existe.
          message = "Muitas tentativas. Tente novamente em alguns minutos.";
        }
        return { success: false, error, message };
      }
      return { success: true };
    },
    [],
  );

  const logout = useCallback(async () => {
    // Apaga e invalida ANTES de esperar a rede, mesmo se signOut não emitir evento.
    encerramentosDaSessaoRef.current++;
    contaDoCacheNoBootRef.current = null;
    erroTransitorioNoBootRef.current = false;
    destinoGooglePendenteRef.current = null;
    removerPendente();
    // A inscrição de push deste aparelho está no nome de quem sai. Só a
    // PRÓPRIA conta pode apagar a linha dela (RLS), então isto vem ANTES do
    // `signOut`, com prazo curto: rede ruim ou erro aqui nunca seguram o Sair.
    const idDeQuemSai = activeUserIdRef.current;
    if (idDeQuemSai) {
      try {
        await cancelarInscricaoDaConta(idDeQuemSai);
      } catch {
        // O módulo não lança; o catch é só o cinto de segurança do Sair.
      }
    }
    // `scope: 'local'`: o padrão do supabase-js é 'global' e revoga os tokens da
    // conta em TODOS os aparelhos; Sair aqui só encerra este.
    let error: { message: string } | null;
    try {
      ({ error } = await aguardarComPrazo(
        supabase.auth.signOut({ scope: "local" }),
        10_000,
        () => erroDeConsultaSemResposta("Saída sem resposta no prazo."),
      ));
    } catch {
      // Prazo ou rejeição de rede: a conta não pode continuar aberta neste
      // aparelho. A resposta tardia não tem continuação que restaure a sessão.
      error = { message: "Não foi possível confirmar a saída." };
    }
    if (error) {
      // #122 — `signOut()` devolvendo erro (rede caída, por exemplo) não
      // dispara o evento `SIGNED_OUT`: sem este ramo, o app continuava
      // "logado" e o token do supabase-js continuava vivo no localStorage,
      // legível no DevTools. Terminamos deslogados MESMO ASSIM — o toast de
      // erro continua existindo, mas deixa de ser a única consequência.
      console.error("[Auth] Erro ao sair:", error.message);
      // Genérico de propósito: rede caída e sessão já expirada dão o mesmo
      // erro aqui, e não temos como distinguir uma causa da outra — mas as
      // duas terminam com a sessão LOCAL limpa de qualquer forma (ver o
      // resto deste bloco), então a mensagem só avisa que o servidor não
      // confirmou, sem apontar uma causa que não foi verificada.
      toast.error(
        "Você saiu deste aparelho, mas não foi possível confirmar a saída no servidor.",
      );
      // Revisão de contexto limpo do diff (achado 1) — sem isto, uma checagem
      // de admin (`checkAdmin`, RPC `is_admin`) que estivesse em voo no
      // momento do logout via `activeUserIdRef.current` ainda apontando para
      // o usuário que saiu, e `applyResult` gravava
      // `ikcous_is_admin_<uuid>` por cima mesmo depois da sessão ter sido
      // encerrada. É a mesma guarda que o listener de `onAuthStateChange`
      // (`supabase.auth.onAuthStateChange`, acima neste efeito) já honra ao
      // atualizar `activeUserIdRef.current = currentUserId` logo no início do
      // callback, para qualquer evento — SIGNED_OUT incluso; este é o único
      // caminho de saída que não a honrava.
      destinoGooglePendenteRef.current = null;
      activeUserIdRef.current = null;
      setSession(null);
      setUser(null);
      setProfile(null);
      setAdminStatus("not-admin");
      setAdminVerificacaoFalhou(false);
      definirModoRecuperacao(false);
      clearLocalUserData();
      limparChavesDaSessaoDoSupabase();
    } else {
      destinoGooglePendenteRef.current = null;
      activeUserIdRef.current = null;
      setSession(null);
      setUser(null);
      setAdminStatus("not-admin");
      setAdminVerificacaoFalhou(false);
      definirModoRecuperacao(false);
    }
  }, [definirModoRecuperacao]);

  const resendConfirmationEmail = useCallback(
    async (email: string): Promise<boolean> => {
      let resposta: Awaited<ReturnType<typeof supabase.auth.resend>>;
      try {
        resposta = await comPrazoDeAutenticacao(
          supabase.auth.resend({
            type: "signup",
            email,
            options: {
              emailRedirectTo: window.location.origin,
            },
          }),
          MENSAGEM_REENVIO_SEM_RESPOSTA,
        );
      } catch (err) {
        if (!ehConsultaSemResposta(err)) throw err;
        toast.error(MENSAGEM_REENVIO_SEM_RESPOSTA);
        return false;
      }
      const { error } = resposta;
      if (error) {
        // O limite de envio (429/`over_email_send_rate_limit`, doc oficial)
        // é a única causa aqui com um sinal estável para distinguir — o
        // resto (rede, provedor) cai no genérico de reenvio.
        // A loja sem envio e o limite do projeto inteiro (ver
        // `@/lib/falha-de-envio-de-email`) vêm antes: não são culpa da cliente.
        console.error(
          "[Auth] Erro ao reenviar e-mail:",
          semEnderecoDeEmail(error.message),
        );
        const falhaDeEnvio = falhaDeEnvioDeEmail(error);
        const message =
          falhaDeEnvio === "loja_sem_envio"
            ? MENSAGEM_REENVIO_LOJA_SEM_ENVIO
            : falhaDeEnvio === "envio_da_loja_falhou"
              ? MENSAGEM_REENVIO_ENVIO_DA_LOJA_FALHOU
              : falhaDeEnvio === "limite_da_loja"
                ? MENSAGEM_LIMITE_DE_EMAIL_DA_LOJA
                : error.status === 429 ||
                    error.code === "over_email_send_rate_limit"
                  ? "Muitas tentativas. Aguarde alguns minutos antes de pedir um novo e-mail. Se você já pediu um, use o e-mail mais recente."
                  : "Não foi possível reenviar o e-mail agora. Tente novamente em instantes.";
        toast.error(message);
        return false;
      }
      // O servidor responde SUCESSO sem mandar e-mail quando o endereço já
      // está confirmado (conta existente), então "reenviado!" era afirmação
      // falsa para quem já tem conta. Condicional, e sem revelar se tem conta
      // (a #120 fechou esse vazamento) — vale para qualquer endereço.
      toast.success(
        "Se este e-mail ainda aguarda confirmação, reenviamos o link. Se pediu mais de um, vale só o e-mail mais recente. Se você já tem conta, entre ou use 'Esqueceu?'.",
      );
      return true;
    },
    [],
  );

  const resetPassword = useCallback(
    async (email: string): Promise<ResetPasswordResult> => {
      try {
        // #120 — antes disto, chamávamos a RPC `check_user_confirmation_status`
        // para decidir entre três respostas diferentes ("not_found",
        // "unconfirmed", "success"). Essa RPC é SECURITY DEFINER e tinha
        // EXECUTE liberado para `anon`: um visitante jogando uma lista de
        // e-mails no endpoint REST descobria quem tem conta e quem
        // confirmou, e a própria UI confirmava isso em texto. A RPC foi
        // revogada (ver migration nova em `supabase/migrations/`); agora
        // chamamos `resetPasswordForEmail` direto, que por design do
        // Supabase Auth NÃO confirma nem nega a existência da conta — a
        // resposta é a mesma independentemente de o e-mail estar cadastrado.
        //
        // Decisão já tomada (não reabrir): perdemos o reenvio automático do
        // e-mail de confirmação que rodava no ramo "unconfirmed" — não dá
        // para mantê-lo sem voltar a distinguir os casos no cliente, que é
        // exatamente o vazamento que estamos fechando. Corrigido na revisão
        // de contexto limpo (achado 4): quem se cadastra e some antes de
        // confirmar NÃO tem hoje um caminho de autoatendimento para um novo
        // link — `resendConfirmationEmail` só é renderizado sob
        // `showConfirmation` (AuthView.tsx), que nasce `false` e só vira
        // `true` dentro de um `signUp` bem-sucedido DA MESMA sessão de
        // navegador. Fechar a enumeração foi a decisão tomada mesmo assim;
        // dar a esse usuário uma entrada nova na tela de login é escopo de
        // outra issue, não desta.
        // O prazo estoura como EXCEÇÃO e cai no `catch` abaixo, que devolve a
        // mesma frase genérica do erro genuíno: nenhuma frase nova que
        // distinga conta cadastrada de não cadastrada (#120).
        const caminhoAtual = window.location.pathname
          .replace(/\/$/, "")
          .toLowerCase();
        const naTelaDeEntrada =
          caminhoAtual === "/auth" || caminhoAtual === "/login";
        const retorno = new URL("/auth", window.location.origin);
        retorno.searchParams.set("type", "recovery");
        const destinoSolicitado = (
          window.history.state as { requested?: unknown } | null
        )?.requested;
        const veioDeRotaDoPainel =
          typeof destinoSolicitado === "string" &&
          (destinoSolicitado === "admin" ||
            (destinoSolicitado.startsWith("admin-") &&
              destinoSolicitado !== "admin-login"));
        const pedidoDoPainel =
          naTelaDeEntrada &&
          (new URLSearchParams(window.location.search).get("origem") ===
            "painel" ||
            veioDeRotaDoPainel);
        if (pedidoDoPainel) {
          retorno.searchParams.set("origem", "painel");
        }
        const { error } = await comPrazoDeAutenticacao(
          supabase.auth.resetPasswordForEmail(email, {
            redirectTo: retorno.href,
          }),
          MENSAGEM_LOGIN_SEM_RESPOSTA,
        );

        if (error) {
          // Erro genuíno (rede, rate limit etc.) — não pode distinguir
          // e-mail cadastrado de não cadastrado, só reportar que algo deu
          // errado no envio. Revisão de contexto limpo (achado 3): o rate
          // limit do Supabase Auth é POR USUÁRIO, então só dispara para quem
          // TEM conta — ecoar `error.message` (ex.: "For security purposes,
          // you can only request this after N seconds") na TELA reabria a
          // mesma enumeração que a RPC revogada causava. A mensagem para o
          // chamador é sempre genérica; o detalhe vai só para o console.
          //
          // Exceção: a LOJA sem envio de e-mail e o limite do projeto inteiro
          // (ver `@/lib/falha-de-envio-de-email`) ganham frase própria — a
          // causa não é a pessoa, e o texto não diz nada sobre a conta.
          console.error(
            "[Auth] resetPasswordForEmail error:",
            semEnderecoDeEmail(error.message),
          );
          const falhaDeEnvio = falhaDeEnvioDeEmail(error);
          return {
            success: false,
            status: "error",
            message:
              falhaDeEnvio === "loja_sem_envio"
                ? pedidoDoPainel
                  ? MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO_PAINEL
                  : MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO
                : falhaDeEnvio === "envio_da_loja_falhou"
                  ? pedidoDoPainel
                    ? MENSAGEM_RECUPERACAO_ENVIO_DA_LOJA_FALHOU_PAINEL
                    : MENSAGEM_RECUPERACAO_ENVIO_DA_LOJA_FALHOU
                  : falhaDeEnvio === "limite_da_loja"
                    ? MENSAGEM_LIMITE_DE_EMAIL_DA_LOJA
                    : MENSAGEM_LINK_DE_RECUPERACAO_NAO_ENVIADO,
          };
        }

        return {
          success: true,
          status: "success",
          message:
            "Se este e-mail estiver cadastrado, enviamos um link de recuperação.",
        };
      } catch (err: any) {
        // Este `catch` só roda quando `resetPasswordForEmail` LANÇA em vez de
        // devolver `{ error }` — uma exceção fora do protocolo normal do
        // GoTrue (o SDK normalmente captura falha de rede/servidor e devolve
        // como `error`, nunca lança; ver AuthUnknownError em
        // node_modules/@supabase/auth-js/dist/module/lib/errors.d.ts). Sem
        // sinal nenhum para distinguir a causa, `err?.message` pode ser
        // absolutamente qualquer coisa — inclusive detalhe interno do banco
        // ou do servidor. Mesma frase do ramo `if (error)` logo acima: a
        // causa é igualmente desconhecida, então não pode ganhar uma
        // terceira frase inventada, e não pode ecoar `err.message` na tela.
        console.error("[Auth] Reset recovery exception:", err);
        return {
          success: false,
          status: "error",
          message: MENSAGEM_LINK_DE_RECUPERACAO_NAO_ENVIADO,
        };
      }
    },
    [],
  );

  const verifyRecoveryCode = useCallback(
    async (email: string, code: string): Promise<boolean> => {
      try {
        console.log("[Auth] Verifying OTP code");
        const { error } = await comPrazoDeAutenticacao(
          supabase.auth.verifyOtp({
            email,
            token: code,
            type: "email",
          }),
          MENSAGEM_CODIGO_SEM_RESPOSTA,
        );

        if (error) {
          console.error("[Auth] OTP verification failed:", error);
          toast.error("Código inválido ou expirado.");
          return false;
        }

        console.log("[Auth] OTP verified successfully. Session created.");
        limparTemporizadorDeValidacaoDoLink();
        aguardandoLinkRef.current = false;
        linkDeRecuperacaoRef.current = null;
        sessaoAnteriorDoCacheRef.current = null;
        contaDaRecuperacaoRef.current = activeUserIdRef.current;
        estadoDaRecuperacaoRef.current = "pronta";
        setEstadoDaRecuperacao("pronta");
        iniciarRecuperacao(activeUserIdRef.current);
        setIsPasswordRecovery(true);
        return true;
      } catch (err) {
        console.error("[Auth] verifyOtp exception:", err);
        // Prazo estourado não é "erro ao verificar": o servidor pode até ter
        // aceitado o código; a frase de conexão lenta diz o que fazer.
        toast.error(
          ehConsultaSemResposta(err)
            ? MENSAGEM_CODIGO_SEM_RESPOSTA
            : "Erro ao verificar código.",
        );
        return false;
      }
    },
    [limparTemporizadorDeValidacaoDoLink],
  );

  const updatePassword = useCallback(
    async (newPassword: string): Promise<boolean> => {
      if (isPasswordRecoveryRef.current && aguardandoLinkRef.current) {
        toast.error(
          estadoDaRecuperacaoRef.current === "erro-rede"
            ? "Não foi possível validar o link por instabilidade na conexão. Tente validar novamente."
            : "Aguarde a validação do seu link de recuperação antes de salvar a nova senha.",
        );
        return false;
      }

      const contaEsperadaDaRecuperacao = isPasswordRecoveryRef.current
        ? contaDaRecuperacaoRef.current
        : null;
      if (contaEsperadaDaRecuperacao !== null) {
        if (
          activeUserIdRef.current !== null &&
          activeUserIdRef.current !== contaEsperadaDaRecuperacao
        ) {
          definirModoRecuperacao(false);
          toast.error(
            "A conta ativa mudou. Abra o link de recuperação novamente para trocar a senha da conta certa.",
          );
          return false;
        }
        try {
          const conferencia = await comPrazoDeAutenticacao(
            supabase.auth.getSession(),
            MENSAGEM_NOVA_SENHA_SEM_RESPOSTA,
          );
          const contaAtivaNoCliente = conferencia?.data?.session?.user?.id;
          if (
            contaAtivaNoCliente &&
            contaAtivaNoCliente !== contaEsperadaDaRecuperacao
          ) {
            definirModoRecuperacao(false);
            toast.error(
              "A conta ativa mudou. Abra o link de recuperação novamente para trocar a senha da conta certa.",
            );
            return false;
          }
        } catch (erroDeConferencia) {
          if (!ehConsultaSemResposta(erroDeConferencia)) {
            throw erroDeConferencia;
          }
          console.error(
            "[Auth] Conferência da conta na troca de senha sem resposta no prazo.",
          );
          toast.error(MENSAGEM_NOVA_SENHA_SEM_RESPOSTA);
          return false;
        }
      }

      let resposta: Awaited<ReturnType<typeof supabase.auth.updateUser>>;
      try {
        resposta = await comPrazoDeAutenticacao(
          supabase.auth.updateUser({
            password: newPassword,
          }),
          MENSAGEM_NOVA_SENHA_SEM_RESPOSTA,
        );
      } catch (erroDeRede) {
        if (!ehConsultaSemResposta(erroDeRede)) throw erroDeRede;
        // O servidor pode ter trocado a senha: a frase manda conferir (entrar
        // com a senha nova) antes de repetir. `isPasswordRecovery` fica como
        // está — só some quando a troca é confirmada.
        console.error("[Auth] Troca de senha sem resposta no prazo.");
        toast.error(MENSAGEM_NOVA_SENHA_SEM_RESPOSTA);
        return false;
      }
      const { error } = resposta;
      if (error) {
        // Tradução por causa (doc oficial do Supabase Auth,
        // https://supabase.com/docs/guides/auth/debugging/error-codes):
        // `same_password` e `weak_password` têm causa única. Diferente do
        // "faça login novamente" que já enganou este repositório antes,
        // `reauthentication_needed` é um mecanismo PRÓPRIO do Supabase Auth
        // para operação sensível — sempre resolve fazendo login de novo,
        // não é um erro de RLS com causa dupla. O que sobra (validação de
        // parâmetro, rede) fica genérico.
        console.error("[Auth] Erro ao atualizar senha:", error.message);
        let message = "Não foi possível atualizar sua senha. Tente novamente.";
        if (error.name === "AuthSessionMissingError") {
          if (isPasswordRecoveryRef.current) {
            message = "Este link expirou ou já foi usado. Peça um novo link.";
            definirModoRecuperacao(false);
            setErroDoLinkNoEndereco("recuperacao");
          } else {
            message =
              "Sua sessão expirou. Faça login novamente para trocar a senha.";
          }
        } else if (error.code === "same_password") {
          message = "A nova senha precisa ser diferente da senha atual.";
        } else if (error.code === "weak_password") {
          message =
            // NÃO prescrever "mais caracteres": o `weak_password` do
            // @supabase/auth-js tem TRÊS causas (lib/types.d.ts:138 —
            // `["length", "characters", "pwned"]`), e em duas delas acrescentar
            // caracteres falha de novo. `characters` pede outra CLASSE de
            // caractere; `pwned` é senha vazada, e uma de 40 caracteres reprova
            // igual. Prescrever a correção de uma causa para as três é o mesmo
            // defeito que este lote existe para matar: a tela nomeando um
            // conserto que não conserta.
            "Senha muito fraca. Escolha outra senha.";
        } else if (erroDeSenhaLongaDoServidor(error)) {
          // Mais de 72 BYTES: rede de segurança, a tela já confere antes.
          message = MENSAGEM_SENHA_LONGA;
        } else if (error.code === "reauthentication_needed") {
          message =
            "Por segurança, é preciso fazer login novamente antes de trocar a senha.";
        }
        toast.error(message);
        return false;
      }
      // Só aqui, com a troca CONFIRMADA: recusa ou prazo estourado acima já
      // retornaram (a senha pode não ter mudado, não há o que proteger).
      // A conta da RESPOSTA da troca é a que teve a senha trocada; a da sessão
      // deste aparelho é o plano B. Sem nenhuma das duas, o push não é mexido.
      // A limpeza roda ANTES de anunciar sucesso e encerrar o modo de
      // recuperação: assim o toast não some enquanto o botão ainda gira em
      // rede lenta, e o AuthView não navega nem desmonta antes do retorno.
      await encerrarOutrasSessoesDaConta(
        resposta.data?.user?.id ??
          contaEsperadaDaRecuperacao ??
          activeUserIdRef.current,
      );
      definirModoRecuperacao(false);
      toast.success("Senha atualizada com sucesso!");
      return true;
    },
    [definirModoRecuperacao],
  );

  const updateProfile = useCallback(
    async (
      updates: {
        full_name?: string | null;
        whatsapp?: string | null;
        avatar_url?: string | null;
        cover_url?: string | null;
      },
      contaEsperadaOuOpcoes?:
        | string
        | { silencioso?: boolean; contaEsperada?: string },
    ): Promise<boolean> => {
      // Quem inicia trabalho assíncrono antes de salvar (ler/comprimir imagem)
      // passa a conta do instante do clique; sem ela, vale a conta atual.
      const opcoes =
        typeof contaEsperadaOuOpcoes === "object"
          ? contaEsperadaOuOpcoes
          : undefined;
      const contaDoClique =
        typeof contaEsperadaOuOpcoes === "string"
          ? contaEsperadaOuOpcoes
          : opcoes?.contaEsperada;
      const contaEsperada = contaDoClique ?? activeUserIdRef.current ?? "";
      try {
        const resultado = await gravarPerfilDaConta(
          {
            p_full_name: updates.full_name ?? null,
            p_whatsapp: updates.whatsapp ?? null,
            p_avatar_url: updates.avatar_url ?? null,
            p_cover_url: updates.cover_url ?? null,
          },
          contaEsperada,
          // Gravação que chega depois do prazo de 20 s: a tela já disse "não
          // deu para confirmar", então só relê o perfil para se corrigir sozinha.
          () => {
            void comPrazo(Promise.resolve(fetchProfile()), 15_000).catch(
              () => {},
            );
          },
        );
        if (!resultado.ok) throw resultado;
        // A gravação JÁ deu certo. Se a releitura pendurar na rede, solta a
        // tela depois do prazo em vez de prender a foto/capa (a releitura
        // atrasada ainda aplica o perfil quando chegar).
        try {
          await comPrazo(Promise.resolve(fetchProfile()), 15_000);
        } catch (erroDaReleitura) {
          if (!(erroDaReleitura instanceof PrazoEsgotado))
            throw erroDaReleitura;
        }
        return true;
      } catch (err: any) {
        // `update_my_profile_secure` não tem nenhum `RAISE EXCEPTION` (ver
        // supabase/migrations/20260806000000_baseline_do_schema_vivo.sql,
        // função `update_my_profile_secure`) — o único `WHERE id = auth.uid()`
        // não gera erro nem quando não afeta linha nenhuma. Erros da RPC
        // (rede, restrição do banco) mantêm a mensagem genérica, sem usar
        // `err.message`. A troca de conta reconhecida antes do envio tem
        // seu próprio aviso fixo.
        if (opcoes?.silencioso) {
          console.error("[Auth] Não foi possível atualizar o perfil.");
          return false;
        }
        console.error("[Auth] Error updating profile:", err);
        // Prazo esgotado: a gravação pode ter chegado ao banco depois, então
        // a frase manda CONFERIR antes de tentar de novo (a mesma de Ajustes
        // da conta) em vez de afirmar que falhou.
        toast.error(
          err?.motivo === "conta_trocada" || err?.motivo === "prazo_esgotado"
            ? mensagemFalhaCpf(err.motivo)
            : "Não foi possível atualizar seu perfil. Tente novamente.",
        );
        return false;
      }
    },
    [fetchProfile],
  );

  // `checkAdmin` é recriado a cada render (fecha sobre refs e setters); o botão
  // "Tentar de novo" lê a versão e a pessoa mais recentes por ref.
  const checkAdminRef = useRef(checkAdmin);
  const usuarioAtualRef = useRef(user);
  useEffect(() => {
    checkAdminRef.current = checkAdmin;
    usuarioAtualRef.current = user;
  });
  const tentarVerificarAdminDeNovo = useCallback(() => {
    const quem = usuarioAtualRef.current;
    if (!quem) return;
    setAdminVerificacaoFalhou(false);
    checkAdminRef
      .current(quem)
      .catch((err: Error) =>
        console.error("[Auth] retry checkAdmin error:", err),
      );
  }, []);

  const validandoLinkManualRef = useRef(false);
  const tentarValidarLinkDeRecuperacao = useCallback(async () => {
    if (
      validandoLinkManualRef.current ||
      !isPasswordRecoveryRef.current ||
      !aguardandoLinkRef.current
    ) {
      return;
    }
    validandoLinkManualRef.current = true;
    estadoDaRecuperacaoRef.current = "validando";
    setEstadoDaRecuperacao("validando");

    const link = linkDeRecuperacaoRef.current;
    try {
      let resultado: {
        data?: { session?: Session | null } | null;
        error?: unknown;
      };
      let eventoDaValidacao: "PASSWORD_RECOVERY" | "INITIAL_SESSION" =
        "INITIAL_SESSION";
      if (
        link?.accessToken &&
        link.refreshToken &&
        typeof supabase.auth.setSession === "function"
      ) {
        eventoDaValidacao = "PASSWORD_RECOVERY";
        resultado = await comPrazoDeAutenticacao(
          supabase.auth.setSession({
            access_token: link.accessToken,
            refresh_token: link.refreshToken,
          }),
          MENSAGEM_VALIDACAO_LINK_SEM_RESPOSTA,
        );
      } else if (
        link?.code &&
        typeof supabase.auth.exchangeCodeForSession === "function"
      ) {
        eventoDaValidacao = "PASSWORD_RECOVERY";
        resultado = await comPrazoDeAutenticacao(
          supabase.auth.exchangeCodeForSession(link.code),
          MENSAGEM_VALIDACAO_LINK_SEM_RESPOSTA,
        );
      } else {
        resultado = await comPrazoDeAutenticacao(
          supabase.auth.getSession(),
          MENSAGEM_VALIDACAO_LINK_SEM_RESPOSTA,
        );
      }

      if (!aguardandoLinkRef.current) return;

      if (resultado.error) {
        if (ehErroTransitorioDeRecuperacao(resultado.error)) {
          marcarErroDeRedeNaRecuperacao();
        } else {
          definirModoRecuperacao(false);
          setErroDoLinkNoEndereco("recuperacao");
        }
        return;
      }

      const sessaoValidada = resultado.data?.session ?? null;
      if (
        sessaoValidada?.user &&
        sessaoPertenceAoLinkDeRecuperacao(
          sessaoValidada,
          eventoDaValidacao,
          linkDeRecuperacaoRef.current,
          sessaoAnteriorDoCacheRef.current,
        )
      ) {
        const contaCacheAnterior =
          sessaoAnteriorDoCacheRef.current?.userId ?? null;
        concluirValidacaoDoLink(sessaoValidada);
        if (
          contaCacheAnterior &&
          contaCacheAnterior !== sessaoValidada.user.id
        ) {
          adminConfirmadoRef.current = null;
          setAdminVerificacaoFalhou(false);
          esquecerRastreioDeConvidado();
          limparPedidoSemResposta();
          limparDadosDaContaAnterior(contaCacheAnterior);
        }
        activeUserIdRef.current = sessaoValidada.user.id;
        contaDoCacheNoBootRef.current = null;
        erroTransitorioNoBootRef.current = false;
        registrarContaNoAparelho(sessaoValidada.user.id);
        setSession(sessaoValidada);
        setUser(sessaoValidada.user);
        setAdminStatus("unknown");
        void fetchProfile(sessaoValidada.user).catch(() => {});
        void checkAdminRef.current(sessaoValidada.user).catch(() => {});
        return;
      }

      marcarErroDeRedeNaRecuperacao();
    } catch (err) {
      if (!aguardandoLinkRef.current) return;
      if (ehErroTransitorioDeRecuperacao(err)) {
        marcarErroDeRedeNaRecuperacao();
      } else {
        definirModoRecuperacao(false);
        setErroDoLinkNoEndereco("recuperacao");
      }
    } finally {
      validandoLinkManualRef.current = false;
    }
  }, [
    concluirValidacaoDoLink,
    definirModoRecuperacao,
    fetchProfile,
    limparDadosDaContaAnterior,
    marcarErroDeRedeNaRecuperacao,
  ]);

  const value = useMemo(
    () => ({
      loginComGoogle,
      restaurarDestinoGoogle,
      mensagemRetornoGoogle: retornoGoogle.mensagem,
      entrarComPasskey,
      cadastrarPasskey,
      session,
      user,
      profile,
      loading,
      isAdmin,
      adminStatus,
      contaAindaTemAcessoAdmin,
      login,
      signUp,
      resetPassword,
      verifyRecoveryCode,
      resendConfirmationEmail,
      updatePassword,
      updateProfile,
      logout,
      fetchProfile,
      isPasswordRecovery,
      setIsPasswordRecovery: definirModoRecuperacao,
      estadoDaRecuperacao,
      tentarValidarLinkDeRecuperacao,
      linkDeRecuperacaoVencido,
      limparLinkDeRecuperacaoVencido,
      linkDeConfirmacaoVencido,
      limparLinkDeConfirmacaoVencido,
      adminVerificacaoFalhou,
      lojistaSemConfirmacao,
      tentarVerificarAdminDeNovo,
    }),
    [
      loginComGoogle,
      restaurarDestinoGoogle,
      retornoGoogle.mensagem,
      entrarComPasskey,
      cadastrarPasskey,
      session,
      user,
      profile,
      loading,
      isAdmin,
      adminStatus,
      contaAindaTemAcessoAdmin,
      login,
      signUp,
      resetPassword,
      verifyRecoveryCode,
      resendConfirmationEmail,
      updatePassword,
      updateProfile,
      logout,
      fetchProfile,
      isPasswordRecovery,
      definirModoRecuperacao,
      estadoDaRecuperacao,
      tentarValidarLinkDeRecuperacao,
      linkDeRecuperacaoVencido,
      limparLinkDeRecuperacaoVencido,
      linkDeConfirmacaoVencido,
      limparLinkDeConfirmacaoVencido,
      adminVerificacaoFalhou,
      lojistaSemConfirmacao,
      tentarVerificarAdminDeNovo,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <AvisoWhatsappGoogle
        key={user?.id ?? "sem-conta"}
        user={user}
        profile={profile}
        habilitado={
          retornoGoogle.iniciado &&
          !retornoGoogle.mensagem &&
          !isPasswordRecovery
        }
        checkout={retornoGoogle.checkout}
        updateProfile={updateProfile}
      />
    </AuthContext.Provider>
  );
};
