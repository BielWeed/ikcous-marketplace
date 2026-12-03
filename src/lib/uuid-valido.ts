/**
 * Mesmo formato de `UUID_DE_REGISTRO` (`destinoPosLogin.ts`) e da guarda SQL
 * em `get_segmented_push_targets` / `get_segmented_push_count`. Evita erro
 * 22P02 no PostgREST e impede que um valor não-UUID caia no ramo `ELSE`
 * ("todos os clientes") da RPC de segmentação.
 */
const UUID_PADRAO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehUuidValido(valor: unknown): valor is string {
  return typeof valor === "string" && UUID_PADRAO.test(valor);
}

export function uuidDeUsuarioValido(valor: unknown): string | undefined {
  return ehUuidValido(valor) ? valor : undefined;
}
