import {
  dddBrasileiroValido,
  limparTelefoneBrasileiro,
} from "@/lib/telefone-br";

/**
 * Link de WhatsApp do cliente do pedido — ou `null` quando o número não
 * abre conversa nenhuma (laudo 0109, A-7).
 *
 * Regra: menos de 10 dígitos é número sem DDD+numero — `wa.me` abre janela
 * morta ou conversa com número inválido, então quem decide NÃO mostrar o
 * botão recebe `null`. 10 ou 11 dígitos (DDD + numero) recebem o prefixo 55
 * do Brasil, como os pontos já faziam. 12+ dígitos já chegam com código de
 * país — passam como estão.
 *
 * Cadastro antigo guarda o zero de tronco ("034 99999-1234"), a operadora
 * ("014 34 …") ou o "0055": o número é normalizado por `limparTelefoneBrasileiro`
 * (a mesma regra das máscaras) antes de contar dígitos e prefixar o 55 — assim
 * o link nunca sai com o zero na frente nem com o 55 duplicado.
 */
export function linkWhatsappDoCliente(
  telefone: string | null | undefined,
): string | null {
  const digitos = limparTelefoneBrasileiro(telefone);
  if (digitos.length < 10) return null;
  if (digitos.length <= 11) return `https://wa.me/55${digitos}`;
  return `https://wa.me/${digitos}`;
}

/**
 * No caixa, só um telefone brasileiro completo pode receber o recibo.
 * O campo avulso já entrega dígitos nacionais: nunca releia o DDD 55 como DDI.
 */
export function linkWhatsappDoClienteDoBalcao(
  telefone: string | null | undefined,
  { jaNacional = false }: { jaNacional?: boolean } = {},
): string | null {
  const texto = telefone?.trimStart();
  if (texto?.startsWith("+") && !texto.startsWith("+55")) return null;

  const nacional = jaNacional
    ? (telefone ?? "")
    : limparTelefoneBrasileiro(texto);
  if (!/^\d{10,11}$/.test(nacional) || !dddBrasileiroValido(nacional))
    return null;
  const completo =
    (nacional.length === 10 && /^[2-5]$/.test(nacional.charAt(2))) ||
    (nacional.length === 11 && nacional[2] === "9");
  return completo ? `https://wa.me/55${nacional}` : null;
}

/** Letras do nome da loja que entram na mensagem do suporte (o resto é cortado). */
export const MAXIMO_DO_NOME_NO_SUPORTE = 60;
/** Endereço maior que isto some da mensagem: cortado ao meio, apontaria para outra loja. */
const MAXIMO_DO_ENDERECO_NO_SUPORTE = 100;
/** Folga para o link do WhatsApp (o limite prático gira em torno de 2000). */
const MAXIMO_DO_LINK_DO_SUPORTE = 1500;

const MENSAGEM_GENERICA_DO_SUPORTE = "Olá! Preciso de ajuda com a minha loja: ";

/**
 * Remove substitutos UTF-16 órfãos ("letra solta" de emoji) sem alterar
 * emojis válidos, acentos, pontuação nem quebras de linha `\n`.
 *
 * `encodeURIComponent` lança `URIError` diante de qualquer substituto isolado
 * (`\uD800`–`\uDFFF` sem par). Sem lookbehind de propósito: Safari/iOS < 16.4
 * não o entende e a regex LANÇA em execução (derrubava o Início do painel no
 * iPhone antigo). O par válido casa primeiro e é devolvido; qualquer
 * substituto que sobra sozinho some.
 */
export function removerSurrogatesOrfaos(valor: string): string {
  return valor.replace(
    /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g,
    (par) => (par.length === 2 ? par : ""),
  );
}

/**
 * Texto de uma linha só: sem controle, sem espaço repetido e sem "letra solta"
 * de emoji (substituto órfão), que faria `encodeURIComponent` lançar.
 */
export function textoDeUmaLinha(valor: string | null | undefined): string {
  return removerSurrogatesOrfaos(valor ?? "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
}

/**
 * Link do botão "Suporte pelo WhatsApp" do painel da lojista: o MESMO número
 * de `linkWhatsappDoCliente`, com a conversa já aberta dizendo de qual loja
 * vem o chamado (o dono atende centenas de lojas num WhatsApp só).
 *
 * Só nome e endereço (domínio) da loja entram no texto — nunca dado de
 * cliente. Nome ausente ou em branco cai para o endereço; sem os dois, uma
 * mensagem genérica válida. O nome é cortado em `MAXIMO_DO_NOME_NO_SUPORTE`
 * letras (por letra inteira: emoji não é partido ao meio) e o link final
 * nunca passa de `MAXIMO_DO_LINK_DO_SUPORTE`.
 */
export function linkDeSuporteWhatsappDaLoja(
  telefone: string | null | undefined,
  loja?: { nome?: string | null; endereco?: string | null } | null,
): string | null {
  const base = linkWhatsappDoCliente(telefone);
  if (!base) return null;

  const nome = Array.from(textoDeUmaLinha(loja?.nome))
    .slice(0, MAXIMO_DO_NOME_NO_SUPORTE)
    .join("")
    .trim();
  const enderecoLimpo = textoDeUmaLinha(loja?.endereco).replace(/ /g, "");
  const endereco =
    enderecoLimpo.length <= MAXIMO_DO_ENDERECO_NO_SUPORTE ? enderecoLimpo : "";

  let texto = MENSAGEM_GENERICA_DO_SUPORTE;
  if (nome && endereco) {
    texto = `Olá! Sou da loja ${nome} (${endereco}) e preciso de ajuda com: `;
  } else if (nome) {
    texto = `Olá! Sou da loja ${nome} e preciso de ajuda com: `;
  } else if (endereco) {
    texto = `Olá! Sou da loja do endereço ${endereco} e preciso de ajuda com: `;
  }

  const link = `${base}?text=${encodeURIComponent(texto)}`;
  return link.length <= MAXIMO_DO_LINK_DO_SUPORTE
    ? link
    : `${base}?text=${encodeURIComponent(MENSAGEM_GENERICA_DO_SUPORTE)}`;
}
