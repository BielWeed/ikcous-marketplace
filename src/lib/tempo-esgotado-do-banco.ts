/**
 * O banco cortou a consulta pelo tempo (Supabase: 8 s para quem está logado).
 * O PostgREST devolve HTTP 500 com `code: "57014"` e a mensagem "canceling
 * statement due to statement timeout" no corpo (docs.postgrest.org, tabela de
 * erros: classe 57* = 500). O erro do supabase-js não traz `status`, só `code`
 * e `message`. Repetir a mesma consulta só gasta mais banco de uma loja que já
 * está lenta: quem repete usa isto para parar. Mesmo critério do resumo do
 * painel (#2405).
 */
export function ehTempoEsgotadoDoBanco(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const { code, message } = erro as { code?: unknown; message?: unknown };
  return (
    code === "57014" ||
    (typeof message === "string" &&
      /statement timeout|canceling statement/i.test(message))
  );
}
