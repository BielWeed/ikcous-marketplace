import { lerChaveSupabase, lerSupabaseUrl } from "@/lib/env-valores";
import { navegadorInternoDaMeta } from "@/lib/google-login";

export interface PasskeyCadastrada {
  id: string;
  friendly_name?: string | null;
  created_at?: string | null;
}

interface AuthPasskeyManager {
  // Assinaturas baseadas na doc oficial (supabase.com/docs/guides/auth/passkeys);
  // validar os tipos exatos em @supabase/auth-js ao rodar o typecheck local.
  list?: () => Promise<{ data: unknown; error: unknown }>;
  update?: (params: unknown) => Promise<{ data: unknown; error: unknown }>;
  delete?: (params: {
    passkeyId: string;
  }) => Promise<{ data?: unknown; error: unknown }>;
}

interface AuthComPasskey {
  // Assinaturas baseadas na doc oficial (supabase.com/docs/guides/auth/passkeys);
  // validar os tipos exatos em @supabase/auth-js ao rodar o typecheck local.
  signInWithPasskey?: () => Promise<{ data: unknown; error: unknown }>;
  registerPasskey?: () => Promise<{ data: unknown; error: unknown }>;
  passkey?: AuthPasskeyManager;
}

/**
 * Converte `supabase.auth` para o contrato mínimo local de passkey (assinaturas
 * vindas da documentação oficial do Supabase Auth Passkeys).
 */
export function passkeyAuthDe(auth: unknown): AuthComPasskey {
  return auth as unknown as AuthComPasskey;
}

/**
 * Normaliza a resposta de `supabase.auth.passkey.list()` para uma lista de
 * passkeys, aceitando array direto ou envelope `{ passkeys }` / `{ items }`.
 */
export function extrairListaDePasskeys(data: unknown): PasskeyCadastrada[] {
  const bruto = Array.isArray(data)
    ? data
    : data && typeof data === "object"
      ? ((data as { passkeys?: unknown; items?: unknown }).passkeys ??
        (data as { items?: unknown }).items)
      : null;
  if (!Array.isArray(bruto)) return [];
  const lista: PasskeyCadastrada[] = [];
  for (const item of bruto) {
    if (!item || typeof item !== "object") continue;
    const registro = item as {
      id?: unknown;
      friendly_name?: unknown;
      friendlyName?: unknown;
      created_at?: unknown;
      createdAt?: unknown;
    };
    if (typeof registro.id !== "string" || !registro.id) continue;
    const nome =
      typeof registro.friendly_name === "string"
        ? registro.friendly_name
        : typeof registro.friendlyName === "string"
          ? registro.friendlyName
          : null;
    const criadoEm =
      typeof registro.created_at === "string"
        ? registro.created_at
        : typeof registro.createdAt === "string"
          ? registro.createdAt
          : null;
    lista.push({
      id: registro.id,
      friendly_name: nome,
      created_at: criadoEm,
    });
  }
  return lista;
}

let sonda: Promise<boolean> | undefined;

/** Limpa o cache da sonda (uso em testes). */
export function resetarCachePasskey(): void {
  sonda = undefined;
}

/**
 * Decisão do dono (09/12/2026): na estreia a digital NÃO aparece em iPhone,
 * iPad nem Mac. O Supabase Auth tem um defeito aberto com passkeys do iCloud
 * (supabase/auth#2732, correção no PR #2779 ainda sem versão) e não há aparelho
 * Apple para provar o contrário. Quem usa Apple continua entrando por e-mail e
 * Google. Para liberar depois (interruptor beta no painel), troque a constante
 * depois de testar num aparelho de verdade.
 */
export const PASSKEY_EM_APARELHO_APPLE = false;

/** iPhone, iPod, iPad (inclusive iPadOS que se diz Mac) e Mac. */
export function ehAparelhoApple(): boolean {
  try {
    if (typeof navigator === "undefined") return false;
    const agente = navigator.userAgent ?? "";
    if (/iPhone|iPad|iPod|Macintosh|Mac OS X/i.test(agente)) return true;
    return /^(Mac|iPhone|iPad|iPod)/i.test(navigator.platform ?? "");
  } catch {
    return false;
  }
}

function navegadorSuportaPasskey(): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (!PASSKEY_EM_APARELHO_APPLE && ehAparelhoApple()) return false;
    if (!window.PublicKeyCredential) return false;
    if (navegadorInternoDaMeta()) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Cache só desta página: falha, prazo esgotado, navegador embutido ou ausência
 * de WebAuthn nunca ligam passkey. Nunca lança.
 */
export function passkeyLigadoNestaLoja(): Promise<boolean> {
  if (!navegadorSuportaPasskey()) return Promise.resolve(false);
  sonda ??= consultarPasskey();
  return sonda;
}

async function consultarPasskey(): Promise<boolean> {
  const controle = new AbortController();
  let prazo: ReturnType<typeof setTimeout> | undefined;
  try {
    const consulta = async (): Promise<boolean> => {
      try {
        const resposta = await fetch(
          `${lerSupabaseUrl().replace(/\/$/, "")}/auth/v1/settings`,
          {
            headers: { apikey: lerChaveSupabase() },
            signal: controle.signal,
          },
        );
        if (!resposta.ok) return false;
        const dados = await resposta.json();
        return dados?.passkeys_enabled === true;
      } catch {
        return false;
      }
    };
    // O prazo cobre também a leitura do corpo e fetches que ignoram abort.
    return await Promise.race([
      consulta(),
      new Promise<boolean>((resolve) => {
        prazo = setTimeout(() => {
          controle.abort();
          resolve(false);
        }, 3000);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(prazo);
  }
}

function lerTextosDoErro(error: unknown): {
  codigos: string[];
  mensagens: string[];
} {
  const codigos: string[] = [];
  const mensagens: string[] = [];
  const coletar = (valor: unknown, profundidade: number) => {
    if (profundidade > 2 || !valor) return;
    if (typeof valor === "string") {
      mensagens.push(valor.toLowerCase());
      return;
    }
    if (typeof valor !== "object") return;
    const obj = valor as {
      code?: unknown;
      error_code?: unknown;
      name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (typeof obj.code === "string") codigos.push(obj.code.toLowerCase());
    if (typeof obj.error_code === "string") {
      codigos.push(obj.error_code.toLowerCase());
    }
    if (typeof obj.name === "string") codigos.push(obj.name.toLowerCase());
    if (typeof obj.message === "string") {
      mensagens.push(obj.message.toLowerCase());
    }
    if (obj.cause) coletar(obj.cause, profundidade + 1);
  };
  coletar(error, 0);
  return { codigos, mensagens };
}

/** Traduz erros de passkey/WebAuthn para português simples, sem jargão técnico. */
export function mensagemDoErroDePasskey(error: unknown): string {
  const { codigos, mensagens } = lerTextosDoErro(error);
  const temCodigo = (alvo: string) => codigos.includes(alvo);
  const temTrecho = (trecho: string) =>
    mensagens.some((m) => m.includes(trecho));

  if (
    temCodigo("error_ceremony_aborted") ||
    temCodigo("notallowederror") ||
    temCodigo("aborterror") ||
    temTrecho("ceremony_aborted") ||
    temTrecho("ceremony was not allowed") ||
    temTrecho("aborted") ||
    temTrecho("cancelled") ||
    temTrecho("canceled")
  ) {
    return "Tudo bem, você pode tentar de novo quando quiser.";
  }

  if (
    temCodigo("webauthn_challenge_expired") ||
    temTrecho("webauthn_challenge_expired") ||
    temTrecho("challenge expired") ||
    temTrecho("challenge has expired")
  ) {
    return "Demorou demais. Toque de novo.";
  }

  if (
    temCodigo("webauthn_verification_failed") ||
    temTrecho("webauthn_verification_failed") ||
    temTrecho("verification failed")
  ) {
    return "Não deu certo neste aparelho. Entre com sua senha ou pelo Google e cadastre a digital de novo.";
  }

  if (
    temCodigo("webauthn_not_supported") ||
    temCodigo("notsupportederror") ||
    temTrecho("does not support webauthn") ||
    temTrecho("webauthn is not supported") ||
    temTrecho("not supported")
  ) {
    return "Este navegador não permite entrar com digital ou rosto. Use seu e-mail e senha ou o Google.";
  }

  if (
    temCodigo("invalidstateerror") ||
    temCodigo("error_authenticator_previously_registered") ||
    temTrecho("already registered") ||
    temTrecho("previously registered")
  ) {
    return "Este aparelho já está cadastrado para esta conta.";
  }

  return "Não foi possível usar sua digital ou rosto agora. Tente de novo ou entre com sua senha.";
}
