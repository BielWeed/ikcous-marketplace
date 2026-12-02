// Mesmo formato no painel e no servidor. O prefixo sozinho também casa
// com Access Tokens e não é suficiente para decidir o que pode ser público.
export const FORMATO_CHAVE_PUBLICA_MP =
    /^(APP_USR|TEST)-[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

export const ERRO_FORMATO_CHAVE_PUBLICA_MP =
    "Copie a chave pública (Public Key) no painel do Mercado Pago. Confira se não colou o token secreto.";

export const ERRO_CHAVE_PUBLICA_IGUAL_AO_TOKEN_MP =
    "A chave pública não pode ser o token secreto. Confira os campos.";

export const ERRO_PAR_DE_AMBIENTES_MP =
    "A chave pública e o token secreto não combinam: o token é de teste e a chave pública não. Copie os dois da MESMA tela do Mercado Pago.";

/**
 * `true` quando a Public Key NÃO é `TEST-` e o Access Token é `TEST-`. O único
 * par `TEST-` observado até hoje é Public Key `TEST-` com token `TEST-`; nunca
 * vimos Public Key `APP_USR-` com token `TEST-`. Recusamos só esse par; o par
 * inverso não é recusado (não provado).
 *
 * A direção contrária (Public Key `TEST-` + token `APP_USR-`) NÃO é recusada
 * DE PROPÓSITO: a Orders API roda cartão de teste com token `APP_USR-`, e o
 * prefixo da Public Key dessa aplicação nunca foi medido. Pendência: medir o
 * prefixo da Public Key de uma aplicação Orders antes de decidir se essa
 * direção também deve ser recusada.
 *
 * É só TEXTO: duas chaves `APP_USR-` de contas diferentes NÃO se distinguem
 * aqui (a Public Key não carrega o número da conta), e isso não é recusado.
 * Sem Public Key ou sem token para comparar (vazio/ausente) nunca é "trocado":
 * quem chama decide o que fazer quando não há com o que comparar.
 */
export function parDeAmbienteTrocado(
    publicKey: string | null | undefined,
    token: string | null | undefined,
): boolean {
    if (!publicKey || !token) return false;
    return !publicKey.startsWith("TEST-") && token.startsWith("TEST-");
}
