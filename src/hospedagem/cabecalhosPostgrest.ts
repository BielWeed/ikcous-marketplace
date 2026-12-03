import { classifyPublicSupabaseKey } from "../lib/publicSupabaseKey";

/**
 * Cabeçalhos públicos para chamadas diretas ao PostgREST na borda.
 *
 * Chaves novas (`sb_publishable_...`) NÃO são JWT e devem viajar apenas em
 * `apikey` — enviá-las em `Authorization: Bearer` faz o PostgREST rejeitar a
 * requisição como JWT malformado. Chaves legadas `anon` (JWT) continuam
 * precisando de `Authorization: Bearer`. Qualquer chave que não seja pública
 * (`sb_secret_`, `service_role`, vazia, malformada) lança
 * `IdentityError("IDENTITY_KEY")` antes de qualquer `fetch`.
 */
export function cabecalhosPostgrest(
  chave: string,
  extras?: Readonly<Record<string, string>>,
): Record<string, string> {
  const classe = classifyPublicSupabaseKey(chave);
  const extrasLimpos = extras
    ? Object.fromEntries(
        Object.entries(extras).filter(([nome]) => {
          const minusculo = nome.toLowerCase();
          return minusculo !== "apikey" && minusculo !== "authorization";
        }),
      )
    : {};
  return {
    apikey: chave,
    ...extrasLimpos,
    ...(classe === "anon-jwt" ? { Authorization: `Bearer ${chave}` } : {}),
  };
}
