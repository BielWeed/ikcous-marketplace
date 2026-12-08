/**
 * Sanitização fechada (lista branca sintática) para logs de erro em Edge Functions.
 *
 * Nunca inclui `err.message`, `details`, `hint`, `stack` nem `String(erro)`:
 * erros de PostgREST, Auth, V8 ou gateways de pagamento podem ecoar tokens
 * (`APP_USR-...`, `Bearer ...`), e-mail, WhatsApp, CPF ou payloads brutos.
 */
const CODIGO_SEGURO = /^[A-Za-z0-9_]{1,32}$/;
const NOME_ERRO_SEGURO = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const IDENTIFICADOR_SEGURO = /^[a-z0-9_]{1,32}$/;

export function codigoSeguroDoErro(erro: unknown): string {
  if (erro instanceof DOMException && erro.name === "AbortError") {
    return "tempo_esgotado";
  }
  if (erro instanceof Error && erro.message === "tempo_esgotado") {
    return "tempo_esgotado";
  }
  if (erro !== null && typeof erro === "object") {
    const codigo = (erro as { code?: unknown }).code;
    if (typeof codigo === "string" && CODIGO_SEGURO.test(codigo)) {
      return codigo;
    }
    const status = (erro as { status?: unknown }).status;
    if (
      typeof status === "number" &&
      Number.isInteger(status) &&
      status >= 100 &&
      status <= 599
    ) {
      return `HTTP ${status}`;
    }
  }
  if (erro instanceof Error) {
    return typeof erro.name === "string" && NOME_ERRO_SEGURO.test(erro.name)
      ? erro.name
      : "Error";
  }
  return "erro_inesperado";
}

export function identificadorSeguroDeLog(valor: unknown): string {
  return typeof valor === "string" && IDENTIFICADOR_SEGURO.test(valor)
    ? valor
    : "desconhecido";
}
