// Mesmo formato no painel e no servidor. O prefixo sozinho também casa
// com Access Tokens e não é suficiente para decidir o que pode ser público.
export const FORMATO_CHAVE_PUBLICA_MP =
    /^(APP_USR|TEST)-[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

export const ERRO_FORMATO_CHAVE_PUBLICA_MP =
    "Copie a chave pública (Public Key) no painel do Mercado Pago. Confira se não colou o token secreto.";

export const ERRO_CHAVE_PUBLICA_IGUAL_AO_TOKEN_MP =
    "A chave pública não pode ser o token secreto. Confira os campos.";

export const ERRO_PAR_DE_AMBIENTES_MP =
    "A chave pública e o token secreto são de ambientes diferentes (um é de teste). Copie os dois da MESMA tela do Mercado Pago.";

/**
 * `true` quando a Public Key e o Access Token são de ambientes diferentes: um
 * começa com `TEST-` e o outro não. O par antigo de teste é sempre
 * `TEST-`/`TEST-`, então o par misto é de contas ou de ambientes misturados
 * (o painel diz "Conectado", o PIX funciona e todo cartão falha).
 *
 * É só TEXTO: duas chaves `APP_USR-` de contas diferentes NÃO se distinguem
 * aqui (a Public Key não carrega o número da conta), e isso não é recusado.
 * Sem token para comparar (vazio/ausente) nunca é "trocado": quem chama decide
 * o que fazer quando não há com o que comparar.
 */
export function parDeAmbienteTrocado(
    publicKey: string | null | undefined,
    token: string | null | undefined,
): boolean {
    if (!publicKey || !token) return false;
    return publicKey.startsWith("TEST-") !== token.startsWith("TEST-");
}
