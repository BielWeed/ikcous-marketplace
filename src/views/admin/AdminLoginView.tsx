import { branding } from "@/config/branding";
import { useAuth } from "@/hooks/useAuth";
import { emailDoCampo } from "@/lib/aparar-email-colado";
import { MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA } from "@/lib/mensagens-auth";
import { primeiraLetra } from "@/lib/primeira-letra";
import type { View } from "@/types";
import { ArrowRight, Eye, EyeOff, Loader2, Lock } from "lucide-react";
import type React from "react";
import { useRef, useState } from "react";
import { ContextoDoAcessoDesktop } from "../shared/ContextoDoAcessoDesktop";

interface AdminLoginViewProps {
  readonly onLogin: () => void;
  readonly onNavigate: (view: View) => void;
  readonly onForgotPassword?: () => void;
}

// Simple admin password - in production, this should be handled server-side
// Password legacy removed

const CREDENCIAIS_INCORRETAS = "E-mail ou senha administrativos incorretos.";
const EMAIL_NAO_CONFIRMADO =
  "Este e-mail administrativo ainda não foi confirmado. Verifique a caixa de entrada.";
const LIMITE_DE_TENTATIVAS =
  "Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.";

// Defeito relatado: a tela desestruturava só `{ success }` do retorno de
// `login` (AuthContext) e por isso só conseguia emitir UMA frase — inclusive
// num bloqueio por excesso de tentativas (429), quando ela afirmava "senha
// incorreta" com a senha CERTA e o lojista tentava de novo, estendendo o
// próprio bloqueio. Mesma tradução por causa de AuthContext.login (doc
// oficial do Supabase Auth: https://supabase.com/docs/guides/auth/debugging/error-codes),
// copiada aqui porque a mensagem é específica desta tela ("administrativos").
//
// A1-fix2 (achado BLOQUEANTE) — o ramo genérico abaixo tinha um literal
// PRÓPRIO ("Não foi possível entrar. Tente novamente."), diferente do que o
// TOAST global de `login` disparava para o mesmo erro
// (`MENSAGEM_ERRO_LOGIN_GENERICA`, que fala em "fale com a loja"). Duas
// frases diferentes na tela ao mesmo tempo, e a que sobrava mandava o DONO
// da loja falar com a loja. Agora o ramo GENÉRICO usa
// `MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA` (`@/lib/mensagens-auth.ts` — não
// mais AuthContext.tsx, A1-fix4 moveu a constante), a MESMA frase
// que `login(email, senha, "admin")` (abaixo, em handleSubmit) usa para o
// toast — nunca mais duas versões do mesmo erro NESSE ramo. Os outros três
// ramos (e-mail não confirmado, 429, credenciais inválidas) continuam com
// literal PRÓPRIO desta tela ("administrativos"), de propósito — a
// divergência ali é deliberada, não o defeito que este comentário descreve.
// A conta bloqueada responde `user_banned` com qualquer senha, então a
// resposta é sobre o E-MAIL enviado. Se a lojista trocou o e-mail enquanto
// esperava, o aviso falaria de outra conta e é descartado.
function respostaDeContaBloqueada(error: unknown): boolean {
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  return (
    detalhes.code === "user_banned" ||
    (typeof detalhes.message === "string" &&
      detalhes.message.includes("User is banned"))
  );
}

export function mensagemDeErroAdminLogin(error: unknown): string {
  const detalhes = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
    status?: unknown;
  };
  const code = typeof detalhes.code === "string" ? detalhes.code : "";
  const message = typeof detalhes.message === "string" ? detalhes.message : "";
  const status =
    typeof detalhes.status === "number" ? detalhes.status : undefined;

  if (
    code === "email_not_confirmed" ||
    message.includes("Email not confirmed")
  ) {
    return EMAIL_NAO_CONFIRMADO;
  }
  if (status === 429) {
    // Verificado na doc oficial: o limite de login é POR ENDEREÇO IP, não
    // por usuário — não revela se a senha está certa ou errada.
    return LIMITE_DE_TENTATIVAS;
  }
  if (code === "user_banned" || message.includes("User is banned")) {
    // A1-fix3 (achado BLOQUEANTE) — PRECISA vir antes do `if (error?.status
    // === 400 ...)` abaixo. `user_banned` é HTTP 400 (conferido na fonte do
    // GoTrue: internal/api/token.go, `user.IsBanned()` devolve
    // `apierrors.NewBadRequestError`, não `NewForbiddenError`/403 — a versão
    // anterior deste arquivo não tinha ramo nenhum para isto e o `status ===
    // 400` genérico abaixo capturava a conta banida como credencial errada).
    //
    // A1-fix5 — ressalva: "400, não 403" vale só no password grant (este
    // caminho). `user_banned` É 403 em OUTROS endpoints do GoTrue
    // (internal/api/auth.go:38, internal/api/verify.go:670,727, via
    // `NewForbiddenError`). E uma nuance que falta acima: `IsBanned()` é
    // checado ANTES de `Authenticate()` — a conta banida devolve
    // `user_banned` com a senha CERTA OU ERRADA, não só com a certa.
    // Fica a genérica-do-lojista, não uma frase própria de banimento — ver
    // o comentário de `MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA` em
    // `@/lib/mensagens-auth.ts` para o motivo (não mais em AuthContext.tsx,
    // A1-fix4 moveu a constante).
    return MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA;
  }
  if (status === 400 || message.includes("Invalid login credentials")) {
    return CREDENCIAIS_INCORRETAS;
  }
  // Causa não distinguível (rede, erro inesperado do servidor, provedor de
  // e-mail desativado): nunca presumir "senha incorreta" sem confirmação, e
  // nunca instruir "fale com a loja" — quem lê esta tela É a loja. Conta
  // banida tem ramo PRÓPRIO acima (não cai mais aqui).
  return MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA;
}

export function AdminLoginView({
  onLogin,
  onNavigate,
  onForgotPassword,
}: AdminLoginViewProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const { login } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const envioEmCurso = useRef(false);
  const camposEditados = useRef({ email: false, senha: false });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (envioEmCurso.current) return;
    envioEmCurso.current = true;
    setError("");
    setIsLoading(true);
    const editado = { email: false, senha: false };
    camposEditados.current = editado;
    try {
      // A1-fix2 — "admin" faz `login` (AuthContext) disparar o toast global
      // com `MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA` no ramo genérico, em vez
      // da frase escrita para o cliente ("fale com a loja"). É a MESMA
      // frase que `mensagemDeErroAdminLogin` usa para o banner inline.
      const {
        success,
        error: loginError,
        message,
      } = await login(email, password, "admin");
      if (success) {
        onLogin();
      } else if (!loginError && message) {
        // Sem `error` o servidor não respondeu no prazo (rede pendurada, ver
        // `PRAZO_DA_AUTENTICACAO_MS` em AuthContext.tsx): `message` já é a
        // frase de conexão lenta, não há causa para traduzir.
        setError(message);
      } else {
        const mensagem = mensagemDeErroAdminLogin(loginError);
        if (
          mensagem === CREDENCIAIS_INCORRETAS &&
          (editado.email || editado.senha)
        ) {
          return;
        }
        if (mensagem === EMAIL_NAO_CONFIRMADO && editado.email) return;
        if (respostaDeContaBloqueada(loginError) && editado.email) return;
        setError(mensagem);
      }
    } catch (err) {
      // Só roda se `login` LANÇAR (não devolver `{ error }`) — não gera um
      // toast divergente (não há toast neste caminho), mas ainda assim não
      // pode inventar uma TERCEIRA frase para uma causa que é a mesma
      // família "não distinguível" do ramo genérico de `mensagemDeErroAdminLogin`.
      setError(MENSAGEM_ERRO_LOGIN_GENERICA_LOJISTA);
      console.error(err);
    } finally {
      envioEmCurso.current = false;
      setIsLoading(false);
    }
  };

  return (
    <div
      data-acesso-desktop="painel"
      className="flex min-h-screen flex-col bg-admin-bg text-zinc-100 selection:bg-admin-gold/30"
    >
      {/* Header */}
      <div className="admin-glass flex items-center justify-between border-b border-admin-border px-6 py-4">
        <button
          onClick={() => onNavigate("home")}
          className="text-[11px] font-black uppercase tracking-wider text-zinc-400 transition-colors hover:text-white"
        >
          Voltar à loja
        </button>
        <span className="text-[11px] font-black uppercase tracking-wider text-white">
          {branding.appName} Admin
        </span>
        <div className="w-20" />
      </div>

      {/* Login Form */}
      <div
        data-acesso-admin-corpo=""
        className="flex flex-1 flex-col items-center justify-center px-4"
      >
        <div data-acesso-quadro="" className="w-full max-w-sm">
          <ContextoDoAcessoDesktop nome={branding.appName} painel />
          {/* Logo */}
          <div data-acesso-cabecalho="" className="mb-10 text-center">
            <div className="mx-auto mb-6 flex size-20 items-center justify-center rounded-[20px] border border-admin-border bg-zinc-950 text-white shadow-premium">
              <span className="text-3xl font-black italic">
                {primeiraLetra(branding.appName)}
              </span>
            </div>
            <h1 className="text-xl font-black uppercase tracking-tighter text-white">
              Painel Administrativo
            </h1>
            <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-500">
              Acesso exclusivo à gestão do lojista
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} action="#" className="space-y-4">
            <div>
              <label
                htmlFor="admin-email"
                className="mb-2 ml-1 block text-[11px] font-black uppercase tracking-widest text-zinc-500"
              >
                E-mail
              </label>
              <input
                type="email"
                id="admin-email"
                name="email"
                value={email}
                onChange={(e) => {
                  setEmail(emailDoCampo(e));
                  camposEditados.current.email = true;
                  if (
                    !isLoading &&
                    (error === CREDENCIAIS_INCORRETAS ||
                      error === EMAIL_NAO_CONFIRMADO)
                  ) {
                    setError("");
                  }
                }}
                autoComplete="username"
                autoCapitalize="none"
                placeholder="admin@exemplo.com"
                className="mb-4 w-full rounded-2xl border border-admin-border bg-admin-surface px-5 py-4 text-sm font-medium text-white transition-all placeholder:text-zinc-700 focus:border-admin-gold focus:outline-none focus:ring-4 focus:ring-admin-gold/20"
                required
              />
              <label
                htmlFor="admin-password"
                title="Senha de Acesso"
                className="mb-2 ml-1 block text-[11px] font-black uppercase tracking-widest text-zinc-500"
              >
                Senha de Acesso
              </label>
              <div className="group relative">
                <Lock className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-zinc-500 transition-colors group-focus-within:text-admin-gold" />
                <input
                  type={showPassword ? "text" : "password"}
                  id="admin-password"
                  name="password"
                  autoComplete="current-password"
                  // Com "Mostrar senha" o campo vira type="text" e o teclado
                  // do celular passaria a pôr maiúscula e "corrigir" a senha.
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    camposEditados.current.senha = true;
                    if (!isLoading && error === CREDENCIAIS_INCORRETAS) {
                      setError("");
                    }
                  }}
                  placeholder="Digite a senha"
                  className="w-full rounded-2xl border border-admin-border bg-admin-surface py-4 pl-11 pr-12 text-sm font-medium text-white transition-all placeholder:text-zinc-700 focus:border-admin-gold focus:outline-none focus:ring-4 focus:ring-admin-gold/20"
                  required
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-1.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-zinc-500 hover:text-zinc-300"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </div>

            {onForgotPassword && (
              <button
                type="button"
                onClick={onForgotPassword}
                className="block min-h-11 text-sm text-zinc-400 underline hover:text-white"
              >
                Esqueceu a senha?
              </button>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={!email || !password || isLoading}
              aria-busy={isLoading}
              className="flex w-full items-center justify-center gap-3 rounded-2xl bg-foreground py-5 text-[11px] font-black uppercase tracking-[0.3em] text-background transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:border-admin-border disabled:bg-zinc-900 disabled:text-zinc-600"
            >
              {isLoading ? (
                <>
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                  <span className="sr-only">Entrando…</span>
                </>
              ) : (
                <>
                  Entrar no Sistema
                  <ArrowRight className="size-4" />
                </>
              )}
            </button>
          </form>

          {/* Security: No default password hints in source code */}
        </div>
      </div>
    </div>
  );
}
