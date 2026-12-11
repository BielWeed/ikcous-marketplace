import { cortarTexto } from "@/lib/cortar-texto";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import { reaisComEspacoComum as reais } from "@/lib/utils";
import { removerSurrogatesOrfaos } from "@/lib/whatsapp-do-cliente";

interface VariacaoDaMensagemWhatsapp {
  readonly name: string;
  readonly value: string;
}

interface DadosDaMensagemWhatsappDoProduto {
  readonly nomeDoProduto: string;
  readonly variacoes: readonly VariacaoDaMensagemWhatsapp[];
  readonly preco: number;
  readonly faltaAlgo: boolean;
  readonly esgotado: boolean;
}

/**
 * Monta o texto de "Dúvidas no WhatsApp" na ficha do produto.
 *
 * - Escolha incompleta (`faltaAlgo`) ou produto/variação esgotado ou pausado
 *   (`esgotado`): a conversa é uma dúvida, sem preço anunciado.
 * - Remove substitutos UTF-16 órfãos antes de cortar/montar a mensagem para
 *   que `encodeURIComponent` nunca lance `URIError`.
 */
export function montarMensagemWhatsappDoProduto({
  nomeDoProduto,
  variacoes,
  preco,
  faltaAlgo,
  esgotado,
}: DadosDaMensagemWhatsappDoProduto): string {
  const variantInfo = variacoes
    .flatMap((v) => {
      const nome = removerSurrogatesOrfaos(
        textoSemControlesDeDirecao(v.name),
      ).trim();
      const valor = removerSurrogatesOrfaos(
        textoSemControlesDeDirecao(v.value),
      ).trim();
      if (!nomeTemConteudoVisivel(nome) || !nomeTemConteudoVisivel(valor)) {
        return [];
      }
      return [`${nome}: ${valor}`];
    })
    .join(", ");
  // Escolha incompleta ou produto/variação indisponível: a mensagem sai sem
  // preço para não anunciar valor que não está disponível para compra.
  const precoNaMensagem = faltaAlgo || esgotado ? "" : ` - ${reais(preco)}`;
  const nomeNaMensagem = cortarTexto(
    removerSurrogatesOrfaos(nomeDoProduto),
    120,
  );
  return removerSurrogatesOrfaos(
    `Olá! Tenho interesse no produto: ${nomeNaMensagem}${variantInfo ? ` (${variantInfo})` : ""}${precoNaMensagem}`,
  );
}
