/**
 * Regra UNICA da busca de produtos: a lista do catalogo, a tela /search e a
 * caixinha de sugestoes do topo usam esta mesma funcao -- se a caixinha diz
 * "2 produtos", a lista tem de mostrar os mesmos 2.
 *
 * A cliente digita "bolsa preta" e espera achar "Bolsa Grande Preta"; antes o
 * filtro exigia a frase inteira, na mesma ordem, e dizia "nenhum resultado".
 * Agora: a busca vira palavras, e TODAS precisam aparecer (em qualquer ordem)
 * no nome, na categoria, na descricao ou no VALOR de uma variacao a venda
 * ("Azul", "GG", "38"). Acento e maiuscula nao contam.
 * (Etiquetas/tags NAO entram: nenhuma tela do painel preenche esse campo, e
 * a lista nunca as procurou -- entrando so na caixinha, ela prometia o que a
 * lista nao entrega.)
 * Variacao: entra so o valor das ATIVAS COM ESTOQUE, nunca o nome do grupo ("Cor",
 * "Tamanho" -- senao "cor" acharia todo produto com variacao). O valor curto
 * (1 ou 2 letras: "M", "P", "42") vale como PALAVRA INTEIRA: por trecho, "m"
 * acharia "Marrom" e "4" acharia o 42.
 *
 * Plural: o plural do portugues muda a palavra, nao so acrescenta "s". De cada
 * palavra digitada (com 4+ letras, para nao amputar "gas" nem "pes") saem as
 * formas no singular, e basta QUALQUER uma aparecer no texto:
 *   - tira o "s":          saias -> saia, shorts -> short, jeans -> jean
 *   - -res/-zes/-ses:      colares -> colar, flores -> flor, luzes -> luz
 *   - -oes/-aes:           cordoes -> cordao, paes -> pao
 *   - vogal + is:          aneis -> anel, lencois -> lencol, azuis -> azul
 *   - e/i/o/u + ns:        batons -> batom, bombons -> bombom
 *   - pares em -il/-eis:  faceis <-> facil, so como palavra inteira
 *   (refis -> refi ja acha "Refil", sem regra de ida para -is)
 * E o caminho de volta, para quem digita o singular e o cadastro esta no
 * plural irregular (palavra inteira): anel -> aneis, refil -> refis, batom -> batons,
 * cartao -> cartoes/cartaes/cartaos, pao -> paes/paos.
 * A forma e buscada POR TRECHO (basta estar dentro do texto) e a forma "sem o
 * s" e sempre um pedaco da palavra digitada, entao o que ja era achado
 * continua sendo -- "oculos", "lapis", "pires" e "onibus" acham a si mesmos.
 * O custo e buscar um pouco mais largo ("jeans" -> "jean").
 *
 * Excecao medida: singular DERIVADO de so 3 letras so vale como PALAVRA
 * INTEIRA no produto. Por trecho, "cases" -> "cas" achava Casaco e tudo da
 * categoria "Casa", "cores" -> "cor" achava Colar Coracao e Corrente, "pares"
 * -> "par" achava Parka. Como palavra inteira, "luzes" ainda acha "Luz de
 * Presenca" e "gases" acha "Botijao de Gas". Forma de 2 letras nunca vale.
 * Sem tolerancia a erro de digitacao, de proposito.
 */
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { normalizeText } from "@/lib/utils";

export const TITULO_BUSCA_SEM_PRODUTOS = "A loja ainda não tem produtos";
export const TEXTO_BUSCA_SEM_PRODUTOS = "Volte em breve.";

/**
 * Apostrofo some dos dois lados: "d'agua" (reto), "d’agua" (curvo do teclado do
 * iPhone) e "dagua" viram a mesma palavra. Fica so na busca: `normalizeText` e'
 * usado por outras telas, que comparam texto literal.
 */
const APOSTROFOS = /['‘’ʼ´`]/g;
export const normalizarParaBusca = (texto: string | null | undefined): string =>
  normalizeText(texto)
    .replace(APOSTROFOS, "")
    .replace(/(\d)[^\S\r\n]+%/g, "$1%")
    .trim();

// eslint-disable-next-line security/detect-unsafe-regex -- medido linear (3 ms em 200 mil chars): o separador [.,] é obrigatório em cada repetição, sem divisão ambígua
const PERCENTUAL_COM_PONTUACAO = /^(\d+(?:[.,]\d+)*%)[^a-z0-9]*$/;
// eslint-disable-next-line security/detect-unsafe-regex -- medido linear (3 ms em 200 mil chars): o separador [.,] é obrigatório em cada repetição, sem divisão ambígua
const PERCENTUAL = /^\d+(?:[.,]\d+)*%$/;

const TAMANHO_MINIMO_PARA_TIRAR_O_S = 4;
/** Singular derivado menor que isto vira ruido ("mais" -> "mal" acharia "malha"). */
const TAMANHO_MINIMO_DO_SINGULAR = 3;
/** Idem para -is -> -l: "pais" -> "pal" acharia "palito". */
const TAMANHO_MINIMO_DO_SINGULAR_EM_L = 4;
/** Singular derivado mais curto que isto so vale como palavra inteira. */
const TAMANHO_MINIMO_PARA_ACHAR_POR_TRECHO = 4;
/** Palavra digitada mais curta que isto so acha variacao como palavra inteira. */
const TAMANHO_MINIMO_PARA_ACHAR_VARIACAO_POR_TRECHO = 3;

export interface FormaDaPalavra {
  /** A forma, ja normalizada (sem acento, minuscula). */
  readonly texto: string;
  /** Verdadeiro: so vale se aparecer como palavra inteira, nao como trecho. */
  readonly palavraInteira: boolean;
}

const porTrecho = (texto: string): FormaDaPalavra => ({
  texto,
  palavraInteira: false,
});

/**
 * O caminho de volta: a palavra digitada e' o SINGULAR e o cadastro esta no
 * plural irregular. So as formas que NAO contem a palavra digitada precisam
 * existir ("colar" ja esta dentro de "colares"). Valem como PALAVRA INTEIRA: o
 * plural cadastrado e' uma palavra, e por trecho "pao" -> "paes" acharia
 * "Capaes" e qualquer sobra de radical curto.
 */
function formasNoPlural(palavra: string): FormaDaPalavra[] {
  const plurais: string[] = [];
  const inteira = (texto: string): FormaDaPalavra => ({
    texto,
    palavraInteira: true,
  });
  // anel -> aneis, lencol -> lencois, azul -> azuis
  if (
    palavra.length >= TAMANHO_MINIMO_DO_SINGULAR_EM_L &&
    /[aeou]l$/.test(palavra)
  ) {
    plurais.push(`${palavra.slice(0, -1)}is`);
  }
  // refil -> refis, funil -> funis, fuzil -> fuzis (consoante + il).
  // Os pares em -eis sao tratados separadamente em formasDaPalavra.
  if (
    palavra.length >= TAMANHO_MINIMO_DO_SINGULAR_EM_L &&
    /[^aeiou]il$/.test(palavra)
  ) {
    plurais.push(`${palavra.slice(0, -1)}s`);
  }
  // batom -> batons, bombom -> bombons
  if (
    palavra.length >= TAMANHO_MINIMO_DO_SINGULAR_EM_L &&
    /[eiou]m$/.test(palavra)
  ) {
    plurais.push(`${palavra.slice(0, -1)}ns`);
  }
  // cartao -> cartoes, cordao -> cordoes, pao -> paes, mao -> maos. "-oes" so
  // com radical de 2+ letras: "pao" -> "poes" acharia Poesia.
  if (palavra.length >= 3 && palavra.endsWith("ao")) {
    const radical = palavra.slice(0, -2);
    if (radical.length >= 2) plurais.push(`${radical}oes`);
    // "mao" so faz "maos": "maes" e outra palavra (Dia das Maes).
    if (palavra !== "mao") plurais.push(`${radical}aes`);
    plurais.push(`${radical}aos`);
  }
  return plurais.map(inteira);
}

// Sem acentos, trocar o sufixo cegamente faria "anéis" achar "anil".
const PARES_EM_IL_EIS = new Map<string, string>(
  [
    ["facil", "faceis"],
    ["util", "uteis"],
    ["fragil", "frageis"],
    ["versatil", "versateis"],
  ].flatMap<[string, string]>(([singular, plural]) => [
    [singular, plural],
    [plural, singular],
  ]),
);

/** Formas que a palavra (JA normalizada, sem acento) pode ter. */
function formasDaPalavra(palavra: string): FormaDaPalavra[] {
  if (PERCENTUAL.test(palavra)) {
    return [{ texto: palavra, palavraInteira: true }];
  }
  const parEmIlEis = PARES_EM_IL_EIS.get(palavra);
  const par: FormaDaPalavra[] = parEmIlEis
    ? [{ texto: parEmIlEis, palavraInteira: true }]
    : [];
  if (
    palavra.length < TAMANHO_MINIMO_PARA_TIRAR_O_S ||
    !palavra.endsWith("s")
  ) {
    return [porTrecho(palavra), ...formasNoPlural(palavra), ...par];
  }
  // A forma "sem o s" mantem o comportamento de sempre: por trecho.
  const formas = new Map<string, FormaDaPalavra>([
    [palavra.slice(0, -1), porTrecho(palavra.slice(0, -1))],
  ]);
  const adicionar = (forma: string, minimo = TAMANHO_MINIMO_DO_SINGULAR) => {
    if (forma.length < minimo || formas.has(forma)) return;
    formas.set(forma, {
      texto: forma,
      palavraInteira: forma.length < TAMANHO_MINIMO_PARA_ACHAR_POR_TRECHO,
    });
  };

  // colares, flores, luzes, gases, portugueses
  if (/[rzs]es$/.test(palavra)) adicionar(palavra.slice(0, -2));
  // cordoes, paes (cordoes -> cordao)
  if (/[oa]es$/.test(palavra)) adicionar(`${palavra.slice(0, -3)}ao`);
  // aneis, lencois, azuis, animais
  if (/[aeou]is$/.test(palavra)) {
    adicionar(`${palavra.slice(0, -2)}l`, TAMANHO_MINIMO_DO_SINGULAR_EM_L);
  }
  // batons, bombons, homens (sem "a": "jeans" nao vira "jeam")
  if (/[eiou]ns$/.test(palavra)) adicionar(`${palavra.slice(0, -2)}m`);

  return [...formas.values(), ...par];
}

const PALAVRAS_DE_LIGACAO = new Set([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "para",
  "com",
  "e",
  "em",
  "a",
  "o",
  "um",
  "uma",
]);

/**
 * Formas aceitas de cada palavra, sem ligacoes quando ha outros termos.
 * A pontuacao das pontas nao conta ("camiseta."), a do meio fica ("3.5"),
 * menos hifen e barra: separam palavras ("guarda-chuva" = "guarda chuva").
 * So a busca precisa separar: o nome ("Guarda-Chuva") ja contem os trechos.
 */
export function palavrasDaBusca(busca: string): FormaDaPalavra[][] {
  // So caractere invisivel (U+200B, U+2800, U+3164...) o `trim()` nao tira: e
  // busca VAZIA, como a busca so com espacos.
  if (!nomeTemConteudoVisivel(busca)) return [];
  // Busca SO de apostrofo ("'", "’"): tirando-os sobra nada, e lista vazia aqui
  // quer dizer "busca vazia = mostrar tudo". Como sempre foi, ela nao acha
  // nada: cai no termo literal, que nao aparece em nenhum texto (os textos
  // comparados tambem estao sem apostrofo).
  const semApostrofo = normalizarParaBusca(busca);
  const palavras = (semApostrofo || normalizeText(busca))
    .split(/\s+/)
    .filter(Boolean);
  const aparadas = palavras
    .flatMap((palavra) => palavra.split(/[-/]+/))
    .map((palavra) => {
      const semPontuacaoInicial = palavra.replace(/^[^a-z0-9]+/g, "");
      return (
        semPontuacaoInicial.match(PERCENTUAL_COM_PONTUACAO)?.[1] ??
        semPontuacaoInicial.replace(/[^a-z0-9]+$/g, "")
      );
    })
    .filter(Boolean);
  // Sem nenhuma letra ou numero (so emoji ou simbolo) a busca segue como antes:
  // acha so quem tem aquilo no nome, nunca vira "lista inteira".
  const termos = aparadas.length > 0 ? aparadas : palavras;
  const semLigacoes = termos.filter((termo) => !PALAVRAS_DE_LIGACAO.has(termo));
  // So ligacoes: preserva a busca antiga. P/M/G e outros tamanhos nao sao ligacoes.
  return (semLigacoes.length > 0 ? semLigacoes : termos).map(formasDaPalavra);
}

const ehLetraOuNumero = (caractere: string | undefined): boolean =>
  caractere !== undefined && /[a-z0-9]/.test(caractere);

/**
 * A forma aparece no texto (JA normalizado)? Por trecho, ou como palavra
 * inteira quando `palavraInteira` (vizinhos sao inicio/fim ou nao-letra).
 */
export function formaAparece(texto: string, forma: FormaDaPalavra): boolean {
  if (!forma.palavraInteira) return texto.includes(forma.texto);
  const percentual = PERCENTUAL.test(forma.texto);
  let posicao = texto.indexOf(forma.texto);
  while (posicao !== -1) {
    const antes = texto[posicao - 1];
    const depois = texto[posicao + forma.texto.length];
    // "50%" não é uma palavra inteira em "1,50%" (nem em "150%").
    const dentroDePercentual =
      percentual &&
      /[.,]/.test(antes ?? "") &&
      /\d/.test(texto[posicao - 2] ?? "");
    if (
      !dentroDePercentual &&
      !ehLetraOuNumero(antes) &&
      !ehLetraOuNumero(depois)
    ) {
      return true;
    }
    posicao = texto.indexOf(forma.texto, posicao + 1);
  }
  return false;
}

/** Cor, tamanho, numero: so o que a variacao ATIVA diz; `name` ("Cor") nao entra. */
interface VariacaoDaBusca {
  sku?: string | null;
  value: string;
  active: boolean;
  stockIncrement?: number;
}

function variacaoAVenda(variacao: VariacaoDaBusca): boolean {
  return variacao.active && (variacao.stockIncrement ?? 0) > 0;
}

/**
 * Uma variacao por linha, para a palavra inteira enxergar onde uma acaba. So a
 * variacao A VENDA casa: ligada E com estoque (o mesmo `stockIncrement > 0` da
 * vitrine, preco-de-vitrine.ts). Sem o estoque, quem buscava "38" com o 38
 * zerado achava o produto como se ele tivesse o tamanho.
 */
function textoDasVariacoes(variacoes?: VariacaoDaBusca[]): string {
  return (variacoes ?? [])
    .filter(variacaoAVenda)
    .flatMap((variacao) =>
      [variacao.value, variacao.sku].map(normalizarParaBusca),
    )
    .join("\n");
}

interface ProdutoDaBusca {
  name: string;
  sku?: string | null;
  description?: string | null;
  category?: string | null;
  variants?: VariacaoDaBusca[];
}

/**
 * TEXTO DE BUSCA MEMORIZADO POR PRODUTO (01/12/2026). Cada letra digitada
 * varre o catálogo inteiro; normalizar de novo nome, categoria, descrição,
 * código e variações de cada produto a cada letra custava ~155 ms por letra
 * numa loja de 1.500 produtos com 40 variações. O texto é feito UMA vez e
 * guardado pelo PRÓPRIO objeto do produto: o catálogo é estado imutável
 * (produto que muda chega como objeto novo -- tempo real, releitura, cofre),
 * então objeto novo = texto refeito, e o WeakMap solta o antigo sozinho.
 */
interface TextoDeBuscaDoProduto {
  /** Nome, categoria, descrição e código, um por linha. */
  readonly texto: string;
  /** Valor e código das variações à venda, um por linha. */
  readonly variacoes: string;
}

const textoDeBuscaPorProduto = new WeakMap<object, TextoDeBuscaDoProduto>();

function textoDeBuscaDoProduto(produto: ProdutoDaBusca): TextoDeBuscaDoProduto {
  const guardado = textoDeBuscaPorProduto.get(produto);
  if (guardado) return guardado;
  const novo: TextoDeBuscaDoProduto = {
    texto: [produto.name, produto.category, produto.description, produto.sku]
      .map(normalizarParaBusca)
      .join("\n"),
    variacoes: textoDasVariacoes(produto.variants),
  };
  textoDeBuscaPorProduto.set(produto, novo);
  return novo;
}

/**
 * A busca é a MESMA para todos os produtos de uma varredura: as palavras dela
 * são separadas uma vez e servem à varredura inteira (só a última busca fica
 * guardada; ninguém de fora recebe estas listas, então ninguém as altera).
 */
let ultimaBusca: string | null = null;
let palavrasDaUltimaBusca: FormaDaPalavra[][] = [];
function palavrasDaBuscaGuardadas(busca: string): FormaDaPalavra[][] {
  if (busca !== ultimaBusca) {
    palavrasDaUltimaBusca = palavrasDaBusca(busca);
    ultimaBusca = busca;
  }
  return palavrasDaUltimaBusca;
}

export function produtoCombinaComBusca(
  produto: ProdutoDaBusca,
  busca: string,
): boolean {
  const palavras = palavrasDaBuscaGuardadas(busca);
  if (palavras.length === 0) return true;
  const { texto, variacoes } = textoDeBuscaDoProduto(produto);
  return palavras.every(
    (formas) =>
      formas.some((forma) =>
        formaAparece(texto, {
          texto: forma.texto,
          // Termo de uma letra nao e trecho; duas so com outro termo.
          // "ca" sozinho completa "camisa"; so ligacoes mantem a busca antiga.
          palavraInteira:
            forma.palavraInteira ||
            (!PALAVRAS_DE_LIGACAO.has(forma.texto) &&
              (forma.texto.length === 1 ||
                (palavras.length > 1 && forma.texto.length < 3))),
        }),
      ) ||
      formas.some((forma) =>
        formaAparece(variacoes, {
          texto: forma.texto,
          palavraInteira:
            forma.palavraInteira ||
            forma.texto.length < TAMANHO_MINIMO_PARA_ACHAR_VARIACAO_POR_TRECHO,
        }),
      ),
  );
}

/**
 * Campos que a PONTUAÇÃO compara, normalizados uma vez por produto (mesma
 * razão e mesma regra de `textoDeBuscaDoProduto`: objeto novo, campos refeitos).
 */
interface CamposDaPontuacao {
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly codigos: readonly string[];
}

const camposDaPontuacaoPorProduto = new WeakMap<object, CamposDaPontuacao>();

function camposDaPontuacaoDoProduto(
  produto: ProdutoDaBusca,
): CamposDaPontuacao {
  const guardado = camposDaPontuacaoPorProduto.get(produto);
  if (guardado) return guardado;
  const novo: CamposDaPontuacao = {
    name: normalizarParaBusca(produto.name).replace(/\s+/g, " "),
    // `description` pode vir nula do banco: `.toLowerCase()` direto quebrava a
    // busca inteira. `normalizarParaBusca` aguenta nulo.
    description: normalizarParaBusca(produto.description).replace(/\s+/g, " "),
    category: normalizarParaBusca(produto.category).replace(/\s+/g, " "),
    codigos: [
      produto.sku,
      ...(produto.variants ?? [])
        .filter(variacaoAVenda)
        .map((variacao) => variacao.sku),
    ]
      .map(normalizarParaBusca)
      .filter(Boolean),
  };
  camposDaPontuacaoPorProduto.set(produto, novo);
  return novo;
}

/**
 * Pontuacao de RELEVANCIA da busca, a mesma na caixinha do topo e na lista da
 * Home ("Relevancia"). Quem entra na lista e' `produtoCombinaComBusca`; a
 * pontuacao so ORDENA. A `busca` e' calculada uma vez e o resultado serve a
 * todos os produtos.
 */
export function pontuadorDaBusca(busca: string) {
  const codigoBuscado = normalizarParaBusca(busca);
  const query = codigoBuscado.replace(/\s+/g, " ");
  const palavras = palavrasDaBusca(busca);
  // Acima da soma máxima sem código exato: nome (100), categoria (40),
  // descrição (5), código parcial (5) e nome/categoria por palavra (20 + 15).
  const bonusCodigoExato = 151 + 35 * palavras.length;

  return (produto: ProdutoDaBusca): number => {
    let score = 0;
    const { name, description, category, codigos } =
      camposDaPontuacaoDoProduto(produto);

    // Exact match
    if (name === query) score += 100;
    // Starts with query
    else if (name.startsWith(query)) score += 85;
    // Contains query
    else if (name.includes(query)) score += 50;

    // Word level score (qualquer forma da palavra: "colares" -> "colar")
    for (const formas of palavras) {
      if (formas.some((forma) => formaAparece(name, forma))) score += 20;
      if (formas.some((forma) => formaAparece(category, forma))) score += 15;
    }

    // Category match
    if (category === query) score += 40;
    else if (category.includes(query)) score += 25;

    // Description match
    if (description.includes(query)) score += 5;

    if (codigoBuscado && codigos.some((codigo) => codigo === codigoBuscado))
      score += bonusCodigoExato;
    else if (
      codigoBuscado &&
      codigos.some((codigo) => codigo.includes(codigoBuscado))
    )
      score += 5;

    return score;
  };
}
