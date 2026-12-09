import type { ChangeEvent } from "react";

// \s já inclui os espaços Unicode (como U+00A0); U+200B precisa ser explícito.
export const ESPACOS_NO_INICIO_DO_EMAIL = /^[\s\u{200B}]+/u;

// O navegador só remove espaço comum de campo de e-mail: quem COLA um endereço
// com espaço invisível (U+00A0, U+200B...) na ponta ficava com o campo inválido
// e o envio barrado sem explicação. Só as pontas; o meio nunca é corrigido.
export function apararEmailColado(valor: string): string {
  // No fim, $1 conserva o último caractere do endereço antes dos espaços.
  return valor
    .replace(ESPACOS_NO_INICIO_DO_EMAIL, "")
    .replace(/([^\s\u{200B}])[\s\u{200B}]+$/u, "$1");
}

// Valor para o estado de um campo type="email" simples (sem controle de
// seleção): durante a digitação, um espaço na ponta pode virar interno na
// próxima tecla, então só o texto COLADO é aparado.
export function emailDoCampo(e: ChangeEvent<HTMLInputElement>): string {
  const veioDeColagem =
    "inputType" in e.nativeEvent &&
    e.nativeEvent.inputType === "insertFromPaste";
  return veioDeColagem ? apararEmailColado(e.target.value) : e.target.value;
}
