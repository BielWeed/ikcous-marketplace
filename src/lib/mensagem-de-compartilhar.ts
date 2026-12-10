import { semInvisiveis } from "@/lib/texto-sem-invisiveis";

const TEM_MARCADOR = /\[(nome|preco|link)\]/i;

function apararFimDoPrefixo(modelo: string): string {
  // A vitrine não reescreve o texto salvo: só evita duplicar o separador.
  let fim = modelo.length;
  while (fim > 0 && /[ \t\xA0]/.test(modelo.charAt(fim - 1))) fim--;
  return modelo.slice(0, fim);
}

/** A frase simples vira prefixo; o modelo completo mantém sua formatação. */
export function normalizarFraseDeCompartilhar(modelo: string): string {
  return TEM_MARCADOR.test(modelo) ? modelo : semInvisiveis(modelo);
}

// A mensagem de compartilhar de um produto, num módulo pequeno e sem
// dependências: a vitrine (ProductView, pacote do cliente) e a prévia do painel
// usam a MESMA função, e a vitrine não pode carregar os modelos do painel.

/**
 * A mensagem de compartilhar de UM produto — a única fonte da vitrine
 * (ProductView) e da prévia de Minha loja, para a lojista aprovar o que o
 * cliente de fato manda.
 *
 * Texto COM marcador ([nome], [preco], [link]) é a mensagem completa da
 * lojista; SEM marcador (o texto padrão) nome e preço vão colados na frente.
 * `temLink` diz se `[link]` já pôs o endereço dentro de `texto`; quando não,
 * `completa` traz o endereço por último (é o que a vitrine copia).
 *
 * Quando `esgotado` é verdadeiro, a mensagem não anuncia preço como disponível
 * (coerente com a ficha e o og:title "Esgotado"). Quando `aPartirDe` é
 * verdadeiro, o preço vai qualificado com "a partir de".
 */
export function montarMensagemDeCompartilhar(
  modelo: string,
  dados: {
    nome: string;
    preco: string;
    link: string;
    aPartirDe?: boolean;
    esgotado?: boolean;
  },
): { texto: string; temLink: boolean; completa: string } {
  const temMarcador = TEM_MARCADOR.test(modelo);
  if (dados.esgotado) {
    if (temMarcador && /\[preco\]/i.test(modelo)) {
      return {
        texto: dados.nome,
        temLink: false,
        completa: `${dados.nome} - ${dados.link}`,
      };
    }
    if (temMarcador) {
      const temLink = /\[link\]/i.test(modelo);
      const texto = modelo.replace(
        /\[(nome|link)\]/gi,
        (_marcador, qual: string) =>
          qual.toLowerCase() === "nome" ? dados.nome : dados.link,
      );
      return {
        texto,
        temLink,
        completa: temLink ? texto : `${texto} - ${dados.link}`,
      };
    }
    const texto = `${apararFimDoPrefixo(modelo)} ${dados.nome}`.trimStart();
    return {
      texto,
      temLink: false,
      completa: `${texto} - ${dados.link}`,
    };
  }
  const temLink = /\[link\]/i.test(modelo);
  const texto = temMarcador
    ? // Uma passada só, com FUNÇÃO: string no lugar do valor faria "$&"/"$1"
      // do nome virarem padrão de substituição, e o nome com "[preco]"
      // seria trocado de novo pela etapa seguinte.
      dados.aPartirDe
      ? modelo.replace(
          /\ba\s+partir\s+de\s+\[preco\]|\b(baixou|caiu)\s+para\s+\[preco\]|\b(?:por\s+apenas|por|para|de)\s+\[preco\]|\[(nome|preco|link)\]/gi,
          (
            _marcador,
            verbo: string | undefined,
            qual: string | undefined,
          ) => {
            if (verbo) return `${verbo}: a partir de ${dados.preco}`;
            if (!qual) return `a partir de ${dados.preco}`;
            const tipo = qual.toLowerCase();
            if (tipo === "nome") return dados.nome;
            if (tipo === "preco") return `a partir de ${dados.preco}`;
            return dados.link;
          },
        )
      : modelo.replace(
          /\[(nome|preco|link)\]/gi,
          (_marcador, qual: string) => {
            const tipo = qual.toLowerCase();
            if (tipo === "nome") return dados.nome;
            if (tipo === "preco") return dados.preco;
            return dados.link;
          },
        )
    : `${apararFimDoPrefixo(modelo)} ${dados.nome} ${dados.aPartirDe ? "a partir de" : "por"} ${dados.preco}`.trimStart();
  return {
    texto,
    temLink,
    completa: temLink ? texto : `${texto} - ${dados.link}`,
  };
}
