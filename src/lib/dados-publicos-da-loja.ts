import type { IdentidadeLegalDaLoja } from "@/lib/identidade-legal-da-loja";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { limparTelefoneBrasileiro } from "@/lib/telefone-br";

export const AVISO_DE_RESPONSABILIDADE_DA_LOJA =
  "Tecnologia por IKCOUS — Os produtos, preços, estoque e entregas são de responsabilidade exclusiva do lojista.";

export function rotuloDoDocumentoDaLoja(
  identidade: IdentidadeLegalDaLoja | null | undefined,
): string | null {
  if (!identidade?.documento || !identidade.tipoDoDocumento) return null;
  return `${identidade.tipoDoDocumento === "cnpj" ? "CNPJ" : "CPF"} ${identidade.documento}`;
}

export function linkDoWhatsappDaLoja(
  numero: string | null | undefined,
): string | null {
  if (!lojaTemWhatsapp(numero)) return null;
  const nacional = limparTelefoneBrasileiro(numero);
  const prefixo = nacional.length === 10 || nacional.length === 11 ? "55" : "";
  return `https://wa.me/${prefixo}${nacional}`;
}
