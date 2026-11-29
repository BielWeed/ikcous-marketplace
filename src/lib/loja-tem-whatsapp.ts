import {
  dddBrasileiroValido,
  limparTelefoneBrasileiro,
} from "@/lib/telefone-br";
import { telefoneNacionalZerado } from "@/lib/telefone-nacional-zerado";

/** Erro para número nacional já limpo; vazio é permitido no painel. */
export function erroDoWhatsappNacionalDaLoja(digitos: string): string | null {
  if (!digitos) return null;
  const inicio = digitos.charAt(2);
  if (digitos.length === 10 && /[7-9]/.test(inicio)) {
    return "Celulares têm 9 dígitos depois do DDD: coloque o 9 na frente.";
  }
  if (digitos.length < 10 || digitos.length > 11) {
    return "Informe DDD + número (10 ou 11 dígitos)";
  }
  if (!dddBrasileiroValido(digitos)) {
    return "Confira o DDD: esse DDD não existe.";
  }
  if (telefoneNacionalZerado(digitos)) {
    return "Esse número de WhatsApp não parece válido. Confira o DDD e o número.";
  }
  if (digitos.length === 10 && !/[2-5]/.test(inicio)) {
    return "Confira o WhatsApp: telefone fixo precisa começar com 2, 3, 4 ou 5 depois do DDD.";
  }
  if (digitos.length === 11 && inicio !== "9") {
    return "Confira o WhatsApp: celular precisa começar com 9 depois do DDD.";
  }
  return null;
}

/** Só oferece contato se o número salvo passar pela mesma régua do painel. */
export function lojaTemWhatsapp(numero: string | null | undefined): boolean {
  const nacional = limparTelefoneBrasileiro(numero);
  return nacional !== "" && erroDoWhatsappNacionalDaLoja(nacional) === null;
}
