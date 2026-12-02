/**
 * Redimensionamento de imagens do Supabase Storage.
 *
 * O app servia todas as imagens no tamanho original: o card de produto baixava
 * 1200x1200 para exibir em 168px, e um banner chegava a 1340 kB de PNG para
 * ocupar 375x200 na tela. Medido no bucket real, com o Accept do navegador:
 *
 *   card de produto   116 kB  ->  20 kB  (width=340, webp)
 *   banner            1340 kB ->  27 kB  (width=750, webp)
 *
 * O endpoint `/render/image/public/` negocia o formato pelo Accept do cliente,
 * então navegador moderno recebe WebP e o antigo recebe JPEG, sem esforço extra.
 *
 * ATENÇÃO, CUSTO: todas as lojas moram na organização paga do Supabase, e lá a
 * transformação PODE responder 200, mas NÃO é de graça. Depois das 100
 * primeiras imagens de ORIGEM distintas da organização (a cota é da
 * organização, não de cada loja), cobra US$ 5 por 1.000 imagens de origem por
 * mês -- cerca de R$ 4.950/mês a 300 lojas, se todas entrassem na lista
 * (estimativa: ~600 imagens de origem por loja, dólar a R$ 5,50).
 * Por isso o padrão é o ORIGINAL (que sempre responde e não custa extra), e
 * entrar na lista abaixo é uma DECISÃO DE CUSTO que o dono aprova; "a loja
 * responde 200 em /render/" NÃO é motivo para entrar. A pirâmide de fotos de 3
 * tamanhos (240/480/960 px, abaixo) já deixa a loja nova leve, sem custo. O
 * teste `imagem-lista-de-lojas-que-transformam-e-decisao-de-custo` trava a
 * lista. Medido em 26/11/2026, com um arquivo que existe (arquivo inexistente
 * responde 400 NoSuchKey nos dois caminhos e não prova nada):
 *
 *   gnjsrucsmjkajijrakzr (Savy)    object 200 112 kB  ->  render 200 webp 12 kB
 *   cafkrminfnokvgjqtkle (IKCOUS)  object 200 177 kB  ->  render 403 FeatureNotEnabled
 *
 * (As duas medidas são de 26/11 e NÃO descrevem o estado de hoje; a regra de
 * custo acima vale para qualquer projeto.) Se um projeto da lista deixar de
 * transformar, `usarImagemOriginal` ainda salva a foto no `onError`.
 *
 * No projeto que NÃO transforma, a foto nova sobe com 3 cópias reduzidas
 * (240/480/960 px, `piramide-da-foto-nomes.ts`) e a original ganha nome
 * MARCADO. Precedência: projeto que transforma (o `/render/` vence a marca) >
 * foto marcada (a menor cópia que cobre a largura) > o original. Se uma cópia
 * faltar, o `onError` dos componentes volta ao original (`usarImagemOriginal`).
 */

import { copiasDe } from "./piramide-da-foto-nomes";

const CAMINHO_ORIGINAL = "/storage/v1/object/public/";
const CAMINHO_TRANSFORMADO = "/storage/v1/render/image/public/";
/**
 * Projetos que o dono aprovou para usar `/render/image/public/` (ver acima).
 * Incluir um projeto aqui custa US$ 5 por 1.000 imagens de origem por mês:
 * só com aprovação do dono. Exportada só para o teste que trava a lista.
 */
export const ORIGENS_QUE_TRANSFORMAM: readonly string[] = [
  "https://gnjsrucsmjkajijrakzr.supabase.co",
];

/** Escada de larguras oferecida ao navegador quando `sizes` é informado. */
const LARGURAS_DISPONIVEIS = [200, 320, 480, 640, 960, 1280] as const;
/** Usada no `src` puro, para o caso raro de o navegador ignorar o srcSet. */
const LARGURA_PADRAO = 640;

export interface OpcoesImagem {
  /** Largura desejada em pixels de imagem (não em CSS pixels). */
  readonly width: number;
  /** 20–100. Padrão 75, que já é indistinguível do original nestes tamanhos. */
  readonly quality?: number;
}

/**
 * true só para arquivo público de um projeto que transforma (lista medida).
 * FONTE ÚNICA da decisão "esta loja usa o `/render/`": a vitrine a usa para
 * escolher o endereço, e o envio do painel (`gravar-foto-com-piramide.ts`) e a
 * duplicação (`copiarImagemParaDuplicacao`) a usam para NÃO gerar as cópias
 * reduzidas numa loja que nunca as serviria.
 */
export function projetoDaFotoTransforma(url: string): boolean {
  return (
    typeof url === "string" &&
    ORIGENS_QUE_TRANSFORMAM.some((origem) =>
      url.startsWith(`${origem}${CAMINHO_ORIGINAL}`),
    )
  );
}

/** Tenta o arquivo público original uma vez quando a transformação falha. */
export function usarImagemOriginal(
  imagem: HTMLImageElement,
  original: string | undefined | null,
): boolean {
  if (!original || (imagem.src === original && !imagem.srcset)) return false;
  if (imagem.dataset.imagemOriginalTentada === original) return false;
  imagem.dataset.imagemOriginalTentada = original;
  imagem.srcset = "";
  imagem.removeAttribute("srcset");
  imagem.src = original;
  return true;
}

/**
 * Foto marcada: a menor cópia cujo maior lado cobre a largura pedida. Pedido
 * maior que a maior cópia volta o ORIGINAL (nunca menos do que foi pedido).
 * `null` = foto sem marca.
 */
function copiaQueCobre(url: string, width: number): string | null {
  const copias = copiasDe(url);
  if (!copias) return null;
  return copias.find((copia) => copia.lado >= width)?.url ?? url;
}

/**
 * Devolve a URL redimensionada (ou a cópia da foto marcada). Qualquer coisa
 * que não seja imagem pública do Supabase (URL externa, data:, string vazia)
 * volta intacta — assim dá para usar em qualquer `src` sem precisar checar antes.
 */
export function imagemRedimensionada(
  url: string | undefined | null,
  { width, quality = 75 }: OpcoesImagem,
): string {
  if (!url) return "";
  if (!projetoDaFotoTransforma(url)) return copiaQueCobre(url, width) ?? url;
  const [base] = url.split("?");
  // `resize=contain` é obrigatório: passando só `width`, o Supabase mantém a
  // ALTURA original e distorce a imagem (medido: width=200 devolvia 200x768 de
  // um original 1376x768). Com contain, a altura acompanha e a proporção fica
  // intacta (960x536 para o mesmo original).
  return `${base.replace(CAMINHO_ORIGINAL, CAMINHO_TRANSFORMADO)}?width=${Math.round(width)}&resize=contain&quality=${quality}`;
}

/**
 * Miniatura da sugestão da busca (quadradinho de 48 px: 120 px de imagem cobre
 * telas de alta densidade). Fonte ÚNICA do tamanho: a SearchBar a desenha e o
 * aquecedor de cache (`useCacheWarmer`) a aquece — a string tem de ser a mesma
 * nos dois, senão o aquecimento deixa de servir a busca.
 */
export function miniaturaDaSugestao(url: string | undefined | null): string {
  return imagemRedimensionada(url, { width: 120, quality: 70 });
}

/**
 * Monta o `srcSet` para o navegador escolher a densidade certa.
 * Em URL não transformável e sem marca devolve string vazia — `srcSet=""` é ignorado com
 * segurança e o `src` continua valendo.
 */
export function conjuntoDeImagens(
  url: string | undefined | null,
  larguras: readonly number[],
  quality = 75,
): string {
  if (!url) return "";
  if (!projetoDaFotoTransforma(url)) {
    // Foto marcada: as cópias que existem, com o lado de cada uma (as
    // larguras pedidas são do `/render/`, que gera qualquer uma).
    // Ressalva conhecida: o descritor `Nw` é o MAIOR lado da cópia, não a
    // largura. Em foto retrato a largura real é menor que N (a cópia de 480
    // de uma foto 3:4 tem 360 de largura), então o navegador pode escolher
    // uma cópia um pouco mais estreita do que o ideal. Em paisagem e quadrada
    // (banner, maioria dos produtos) o descritor é exato. Comportamento
    // mantido de propósito: a largura real não está no nome do arquivo.
    const copias = copiasDe(url);
    if (!copias) return "";
    return copias.map((copia) => `${copia.url} ${copia.lado}w`).join(", ");
  }
  return larguras
    .map((w) => `${imagemRedimensionada(url, { width: w, quality })} ${w}w`)
    .join(", ");
}

/**
 * Marca uma URL de imagem como "nova tentativa N" (`_r=N`), para o navegador e
 * a CDN não devolverem de novo uma falha guardada. Só mexe em http(s): `data:`
 * e `blob:` voltam intactos (um `?` no meio deles corromperia a imagem), e a
 * tentativa 0 -- o pedido original -- nunca é marcada.
 */
export function comMarcaDeTentativa(url: string, tentativa: number): string {
  if (tentativa <= 0 || !/^https?:\/\//i.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}_r=${tentativa}`;
}

/** O mesmo, para cada candidata de um `srcSet` ("url 320w, url 640w"). */
export function conjuntoComMarcaDeTentativa(
  srcSet: string | undefined,
  tentativa: number,
): string | undefined {
  if (!srcSet || tentativa <= 0) return srcSet;
  return srcSet
    .split(",")
    .map((candidata) => {
      const [url, ...descritor] = candidata.trim().split(/\s+/);
      return [comMarcaDeTentativa(url, tentativa), ...descritor].join(" ");
    })
    .join(", ");
}

/** Atributos compartilhados entre a imagem exibida e seu pré-carregamento. */
export function atributosDeImagem(
  url: string,
  { sizes, quality = 75 }: { sizes?: string; quality?: number },
) {
  return {
    src: sizes
      ? imagemRedimensionada(url, { width: LARGURA_PADRAO, quality })
      : url,
    srcSet: sizes
      ? conjuntoDeImagens(url, LARGURAS_DISPONIVEIS, quality)
      : undefined,
    sizes: sizes || undefined,
  };
}
