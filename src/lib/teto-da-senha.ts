// O servidor de login (GoTrue) recusa senha com MAIS DE 72 BYTES: 400
// `validation_failed` com "Password cannot be longer than 72 characters"
// (fonte: supabase/auth, `internal/api/password.go` — `len(password) >
// MaxPasswordLength`; `len` de string em Go conta BYTES UTF-8, e o 72 é o
// limite do bcrypt). Letra acentuada ocupa 2 bytes, emoji 4: uma frase-senha
// de 40 letras acentuadas já passa do teto. Sem esta conferência a tela
// deixava a pessoa enviar e ela lia "Não foi possível concluir o cadastro",
// sem saber que o problema era o tamanho.
//
// Módulo SEM nenhum import de runtime (mesma razão de `mensagens-auth.ts`):
// é lido por `AuthView`, `AccountSettingsView` e `AuthContext`, e não pode
// arrastar o cliente do Supabase para o teste de uma tela.

export const TETO_DA_SENHA_EM_BYTES = 72;

export const MENSAGEM_SENHA_LONGA =
  "Use uma senha de até 72 letras e números (acentos contam em dobro).";

const CODIFICADOR = new TextEncoder();

/** A senha, exatamente como será enviada (sem aparar), passa do teto do servidor? */
export function senhaPassaDoTetoDoServidor(senha: string): boolean {
  return CODIFICADOR.encode(senha).length > TETO_DA_SENHA_EM_BYTES;
}

/**
 * Rede de segurança do tradutor de erro: o servidor recusou a senha por
 * tamanho. Só conta com a MENSAGEM do teto ("longer than") E o sinal de
 * validação (status 400 ou código `validation_failed`) — NÃO é "todo
 * `validation_failed`", que é um 400 amplo (e-mail, parâmetro ausente...) e
 * continua na frase genérica.
 */
export function erroDeSenhaLongaDoServidor(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const { status, code, message } = erro as {
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (typeof message !== "string" || !/longer than/i.test(message)) {
    return false;
  }
  return status === 400 || code === "validation_failed";
}
