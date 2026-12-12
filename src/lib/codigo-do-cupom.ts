import { caractereSemDesenho } from "@/lib/nome-visivel";

// Aspas, pontuação e formatação do WhatsApp (* _ ` ~) coladas nas pontas.
// Só a 2ª tentativa do checkout as apara — a 1ª consulta continua fiel ao que
// foi digitado (um cupom legado pode ter pontuação).
const PONTUACAO_NAS_PONTAS = new Set([
  '"',
  "'",
  "\u201c",
  "\u201d",
  "\u2018",
  "\u2019",
  "\u00ab",
  "\u00bb",
  ".",
  ",",
  "!",
  "?",
  ";",
  ":",
  "(",
  ")",
  "[",
  "]",
  "*",
  "_",
  "`",
  "~",
]);

/**
 * Primeira consulta do checkout: tira caracteres invisíveis colados (WhatsApp,
 * Word...) e compõe sinais, sem tirar acento, espaço do meio nem pontuação.
 */
export function codigoDigitadoDoCupom(valor: string): string {
  return Array.from(valor)
    .filter((caractere) => caractere === " " || !caractereSemDesenho(caractere))
    .join("")
    .trim()
    .toUpperCase()
    .normalize("NFC");
}

/**
 * Código do cupom como o painel grava: maiúsculas, sem espaço e SEM ACENTO.
 *
 * O servidor compara o código sem ignorar acento. Se o painel gravasse
 * "VERÃO10", a cliente que digita "VERAO10" recebia "Cupom inválido ou
 * expirado". Mesma técnica de `normalizeText` (NFD + tirar os sinais).
 *
 * Também tira o caractere invisível (U+200B, U+200E, U+FEFF...) que vem de
 * texto colado do WhatsApp/Word: o `\s` não o pega, o cupom era gravado com
 * ele e ninguém conseguia digitar o código. Mesma definição de "invisível"
 * do `nome-visivel` (o checkout já a usa).
 */
export function normalizarCodigoDoCupom(
  valor: string | null | undefined,
): string {
  return Array.from(valor || "")
    .filter((caractere) => !caractereSemDesenho(caractere))
    .join("")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .trim()
    .replace(/\s+/g, "");
}

/**
 * Segunda tentativa do checkout: o código normalizado (sem invisíveis, sem
 * acento, sem espaço e em maiúsculas) com aspas e pontuação aparadas SÓ das
 * pontas (`"BEMVINDA10"`, `BEMVINDA10.`). Pontuação do meio fica intacta.
 */
export function codigoAlternativoDoCupom(
  valor: string | null | undefined,
): string {
  const normalizado = normalizarCodigoDoCupom(valor);
  let inicio = 0;
  let fim = normalizado.length;
  while (inicio < fim && PONTUACAO_NAS_PONTAS.has(normalizado.charAt(inicio))) {
    inicio += 1;
  }
  while (
    fim > inicio &&
    PONTUACAO_NAS_PONTAS.has(normalizado.charAt(fim - 1))
  ) {
    fim -= 1;
  }
  return normalizado.slice(inicio, fim);
}

/**
 * A recusa do servidor foi "este código não existe"? É a frase de
 * `validate_coupon_secure_v2` para código desconhecido, cupom desligado e
 * exclusivo de outra conta (as três respondem igual de propósito). Só ela
 * justifica tentar o código por outra grafia: "expirou", "limite de uso" e
 * "faltam R$" provam que o cupom EXISTE e que a grafia estava certa.
 */
export function ehRecusaDeCupomInexistente(
  mensagem: string | null | undefined,
): boolean {
  return /^cupom inv[aá]lido ou expirado\.?$/i.test((mensagem ?? "").trim());
}

/**
 * Código do cupom que vai para o servidor. Se a pessoa NÃO mexeu no código de
 * um cupom que já existe, ele segue intacto: cupom antigo "VERÃO10" já
 * distribuído não pode ser renomeado em silêncio só porque a lojista abriu a
 * tela para prorrogar a validade. Só o que foi digitado é normalizado.
 */
export function codigoDoCupomParaSalvar(
  atual: string | null | undefined,
  original: string | null | undefined,
): string {
  if (original && atual === original) return original;
  return normalizarCodigoDoCupom(atual);
}
