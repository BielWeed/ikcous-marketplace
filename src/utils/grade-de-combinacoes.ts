/**
 * Grade de combinações — o lojista escolhe os valores de cada atributo
 * (Cor: Amarela, Verde × Tamanho: PP, P, M, G, GG) e o app gera TODAS as
 * combinações de uma vez, criando SÓ as que ainda não existem no produto.
 *
 * Aprovação do dono (14/09/2026, peça 21): desenho A "grade de uma vez" com
 * reaproveitamento de valores, SEM migration — cada combinação vira uma linha
 * comum de `product_variants` (name="Cor / Tamanho", value="Amarela / PP"),
 * pelo mesmo caminho da peça 19 (`variante-composta.ts`). Teto aprovado:
 * 3 atributos e 60 linhas POR PRODUTO (os grandes limitam do mesmo jeito —
 * Shopify 3/100, Nuvemshop 3/1.000; algumas dezenas cobre roupa com folga).
 *
 * TUDO que decide identidade mora aqui, fora da tela, para poder ser testado
 * sem montar o modal. Duas regras do estudo (`criticas-grade-variantes.md`,
 * 1.2 e 1.4) comandam o desenho:
 *
 *  1. Comparar combinação POR PARES NORMALIZADOS (minúsculas, sem espaço das
 *     pontas), nunca pela string pronta — "azul / pp" e "Amarela / PP" são a
 *     mesma combinação, e o banco NÃO tem UNIQUE (product_id, name, value)
 *     para segurar a duplicata: a proteção inteira é esta função.
 *  2. Só " / " (com espaços) separa atributos na edição; "34/36" é texto.
 *     A junção também não pode criar esse separador DENTRO de um pedaço:
 *     "P /" antes de outro valor desmontaria em pares diferentes.
 *
 * Linha DESATIVADA continua existindo: entra no conjunto de existentes e a
 * grade não a recria nem a reativa — quem quiser a combinação de volta usa
 * "Reativar" na linha (a grade nunca converte nada silenciosamente).
 */

import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import {
  type IdentidadeDeVariante,
  SEPARADOR_DE_ATRIBUTOS,
} from "@/utils/variante-composta";

/** Teto aprovado de dimensões da grade (Shopify e Nuvemshop: 3 também). */
import { MAX_ATRIBUTOS_DA_GRADE } from "./atributos-da-variacao";
export { MAX_ATRIBUTOS_DA_GRADE } from "./atributos-da-variacao";

/** Teto aprovado de linhas POR PRODUTO (existentes + novas da grade). */
export const MAX_LINHAS_DA_GRADE = 60;

/**
 * O recado do teto de linhas por produto, para QUALQUER porta de entrada de
 * variação nova (o "+ Novo" unitário também): `null` se ainda cabe uma, ou a
 * frase pronta para o toast. Desligar uma variação não abre espaço — a linha
 * desligada continua existindo —, por isso o recado manda apagar.
 */
export function recadoDoTetoDeVariacoes(quantasJaTem: number): string | null {
  if (quantasJaTem < MAX_LINHAS_DA_GRADE) return null;
  return `Este produto já tem ${quantasJaTem} variações — o máximo é ${MAX_LINHAS_DA_GRADE}. Apague alguma que você não vende mais para abrir espaço.`;
}

/** Um atributo digitado no passo 1 do modal: "Tamanho" + ["PP","P","M"]. */
export interface AtributoDaGrade {
  name: string;
  valores: string[];
}

export interface GradeGerada {
  /** Só as combinações que AINDA NÃO EXISTEM no produto, na ordem em que
   *  aparecem na grade (primeiro atributo varia mais devagar). */
  linhas: IdentidadeDeVariante[];
  /** Mensagem pronta para o toast do primeiro problema, ou `null`. */
  erro: string | null;
}

/** "  Azul " e "azul" são o MESMO valor — comparação de combinação é por
 *  chave normalizada, não pela grafia (crítica 1.2 do estudo). */
const chaveMinuscula = (texto: string): string =>
  texto.trim().toLocaleLowerCase();

/** A identidade inteira da linha vira UMA chave: atributos e valores
 *  desmontados pelo separador e normalizados. Linha legada de um atributo
 *  ("Cor" / "Branca") e combinação de um par da grade caem na mesma chave.
 *
 *  A chave é `JSON.stringify([nomes, valores])` — duas listas, não texto
 *  colado. Colar com "|" e "#" era ambíguo: Cor "A|B" × Tamanho "C" e Cor "A"
 *  × Tamanho "B|C" davam a MESMA chave, e a grade pulava uma combinação
 *  legítima como se já existisse. Em JSON cada pedaço é uma string entre
 *  aspas dentro de uma lista: nenhum caractere do valor muda a fronteira. */
export function chaveDaIdentidade(identidade: IdentidadeDeVariante): string {
  const nomes = identidade.name
    .split(SEPARADOR_DE_ATRIBUTOS)
    .map(chaveMinuscula);
  const valores = identidade.value
    .split(SEPARADOR_DE_ATRIBUTOS)
    .map(chaveMinuscula);
  return JSON.stringify([nomes, valores]);
}

/**
 * O gerador: valida os atributos do passo 1, monta o produto cartesiano e
 * devolve SÓ as linhas faltantes. Devolve o primeiro erro válido como
 * mensagem pronta para o toast (mesma forma de `validarAtributos`).
 *
 * @param atributos  os grupos do passo 1, na ordem em que o lojista montou
 * @param existentes TODAS as linhas do produto — ativas e desativadas
 */
export function gerarGrade(
  atributos: AtributoDaGrade[],
  existentes: IdentidadeDeVariante[],
): GradeGerada {
  if (atributos.length === 0) {
    return {
      linhas: [],
      erro: "Escolha os atributos da grade (ex: Cor e Tamanho) e os valores de cada um.",
    };
  }
  if (atributos.length > MAX_ATRIBUTOS_DA_GRADE) {
    return {
      linhas: [],
      erro: `A grade aceita no máximo ${MAX_ATRIBUTOS_DA_GRADE} atributos (ex: Cor, Tamanho e Estampa).`,
    };
  }

  const limpos: { name: string; valores: string[] }[] = [];
  const nomesVistos = new Set<string>();
  for (const [indice, atributo] of atributos.entries()) {
    const nome = atributo.name.trim();
    if (!nomeTemConteudoVisivel(nome)) {
      return {
        linhas: [],
        erro: "O nome do atributo (ex: Cor, Tamanho) é obrigatório.",
      };
    }
    if (
      nome.includes(SEPARADOR_DE_ATRIBUTOS) ||
      (indice < atributos.length - 1 &&
        nome.endsWith(SEPARADOR_DE_ATRIBUTOS.trimEnd()))
    ) {
      return {
        linhas: [],
        erro: `O atributo "${nome}" se confunde com o separador " / " entre atributos. Retire os espaços junto da barra.`,
      };
    }
    const chaveDoNome = chaveMinuscula(nome);
    if (nomesVistos.has(chaveDoNome)) {
      return {
        linhas: [],
        erro: `O atributo "${nome}" está repetido — use atributos diferentes (ex: Cor e Tamanho).`,
      };
    }
    nomesVistos.add(chaveDoNome);

    // Vazio é ignorado (sobra de digitação não bloqueia a grade), duplicado
    // é fundido na primeira grafia. Só o separador exato é reservado; " /"
    // no fim também o forma ao receber o espaço da junção com o próximo.
    const valores: string[] = [];
    const valoresVistos = new Set<string>();
    for (const valorBruto of atributo.valores) {
      const valor = valorBruto.trim();
      if (!nomeTemConteudoVisivel(valor)) continue;
      if (
        valor.includes(SEPARADOR_DE_ATRIBUTOS) ||
        (indice < atributos.length - 1 &&
          valor.endsWith(SEPARADOR_DE_ATRIBUTOS.trimEnd()))
      ) {
        return {
          linhas: [],
          erro: `O valor "${valor}" (em ${nome}) se confunde com o separador " / " entre atributos. Retire os espaços junto da barra.`,
        };
      }
      const chaveDoValor = chaveMinuscula(valor);
      if (valoresVistos.has(chaveDoValor)) continue;
      valoresVistos.add(chaveDoValor);
      valores.push(valor);
    }
    if (valores.length === 0) {
      return {
        linhas: [],
        erro: `Escolha ao menos um valor para "${nome}" (ex: Azul).`,
      };
    }
    limpos.push({ name: nome, valores });
  }

  const existentesVistos = new Set(existentes.map((e) => chaveDaIdentidade(e)));

  // Cartesiano por acumulação: o primeiro atributo varia mais devagar —
  // [Amarela, Verde] × [PP, P] sai Amarela/PP, Amarela/P, Verde/PP, Verde/P,
  // a mesma ordem em que a grade é exibida no passo 2 do modal.
  let combos: string[][] = limpos[0].valores.map((valor) => [valor]);
  for (const seguinte of limpos.slice(1)) {
    const acumulado: string[][] = [];
    for (const combo of combos) {
      for (const valor of seguinte.valores) {
        acumulado.push([...combo, valor]);
      }
    }
    combos = acumulado;
  }

  const linhas: IdentidadeDeVariante[] = [];
  const novasVistas = new Set<string>();
  for (const combo of combos) {
    const identidade: IdentidadeDeVariante = {
      // Um atributo só sai CRU ("Cor" / "Azul"), igual ao caso simples da
      // peça 19 — a grade de uma dimensão não inventa separador.
      name: limpos
        .map((atributo) => atributo.name)
        .join(SEPARADOR_DE_ATRIBUTOS),
      value: combo.join(SEPARADOR_DE_ATRIBUTOS),
    };
    const chave = chaveDaIdentidade(identidade);
    if (existentesVistos.has(chave) || novasVistas.has(chave)) continue;
    novasVistas.add(chave);
    linhas.push(identidade);

    // Teto POR PRODUTO (proposta aprovada): o que já existe + o que a grade
    // cria não pode passar de 60 — aborta no excedente, sem cortar silencioso.
    if (existentes.length + linhas.length > MAX_LINHAS_DA_GRADE) {
      return {
        linhas: [],
        erro: `A grade passaria de ${MAX_LINHAS_DA_GRADE} variantes neste produto (ele já tem ${existentes.length}). Escolha menos valores — ou desative combinações que não vende mais.`,
      };
    }
  }

  return { linhas, erro: null };
}

/**
 * A conta ao vivo do passo 1 ("3 cores × 3 tamanhos = 9 combinações"): quantos
 * valores distintos cada atributo tem e quantas combinações são NOVAS. Não
 * valida nem aborta no teto (`gerarGrade` é quem recusa): só conta, para o
 * resumo poder mostrar o número mesmo quando ele passa do limite. As que já
 * existem no produto (ativas ou não) não entram, como em `gerarGrade`.
 */
export function contarCombinacoesDaGrade(
  atributos: AtributoDaGrade[],
  existentes: IdentidadeDeVariante[],
): { porAtributo: number[]; novas: number } {
  const valores = atributos.map(
    (a) =>
      new Set(a.valores.map(chaveMinuscula).filter(nomeTemConteudoVisivel)),
  );
  const porAtributo = valores.map((v) => v.size);
  const total = porAtributo.reduce((produto, n) => produto * n, 1);
  if (atributos.length === 0 || total === 0) return { porAtributo, novas: 0 };
  const nomes = atributos.map((a) => chaveMinuscula(a.name));
  const jaExistem = new Set<string>();
  for (const existente of existentes) {
    const nomesDela = existente.name
      .split(SEPARADOR_DE_ATRIBUTOS)
      .map(chaveMinuscula);
    const valoresDela = existente.value
      .split(SEPARADOR_DE_ATRIBUTOS)
      .map(chaveMinuscula);
    if (
      nomesDela.length === nomes.length &&
      valoresDela.length === nomes.length &&
      nomesDela.every((nome, i) => nome === nomes.at(i)) &&
      valoresDela.every((valor, i) => valores.at(i)?.has(valor))
    ) {
      jaExistem.add(chaveDaIdentidade(existente));
    }
  }
  return { porAtributo, novas: total - jaExistem.size };
}

/** Mesma limpeza do SKU do modal unitário: caixa alta e espaço vira hífen. */
const sanitizarSku = (texto: string): string =>
  texto.trim().toUpperCase().replace(/\s+/g, "-");

/**
 * O SKU de cada linha da grade: base do lojista + sufixo curto por valor
 * ("BLU" + Amarela + P → "BLU-AMA-P"), no padrão do protótipo aprovado.
 * Base vazia = linha sem SKU (o `upsertVariants` grava NULL, igual ao fluxo
 * unitário). Repetido DENTRO do lote ganha sufixo numérico ("-2", "-3"…):
 * um SKU repetido derruba O LOTE INTEIRO no banco (`product_variants_sku_key`
 * é UNIQUE) — crítica 1.4 do estudo. A colisão com SKU de FORA do lote é
 * `primeiroSkuEmColisao`, logo abaixo.
 */
export function skusDaGrade(
  base: string,
  linhas: IdentidadeDeVariante[],
): string[] {
  const baseLimpa = sanitizarSku(base);
  if (baseLimpa === "") {
    return linhas.map(() => "");
  }
  const usados = new Set<string>();
  return linhas.map((linha) => {
    const sufixos = linha.value
      .split(SEPARADOR_DE_ATRIBUTOS)
      // Por caractere inteiro, não por unidade UTF-16: um emoji ocupa 2 e o
      // `slice` o partia ao meio (meia letra solta no SKU).
      .map((valor) => Array.from(sanitizarSku(valor)).slice(0, 3).join(""))
      .filter((pedaco) => pedaco !== "");
    const sugerido = [baseLimpa, ...sufixos].join("-");
    let candidato = sugerido;
    let ordinal = 2;
    while (usados.has(candidato)) {
      candidato = `${sugerido}-${ordinal}`;
      ordinal += 1;
    }
    usados.add(candidato);
    return candidato;
  });
}

/** O primeiro SKU do lote que já pertence a outro produto/linha — o modal
 *  recusa o efetivar mostrando ELE, em vez de deixar o banco derrubar o lote
 *  com toast genérico ("Erro ao salvar as variantes" sem dizer qual linha). */
export function primeiroSkuEmColisao(
  skus: string[],
  ocupados: string[],
): string | null {
  const ocupadas = new Set(
    ocupados.map((sku) => sku.trim().toUpperCase()).filter(Boolean),
  );
  for (const sku of skus) {
    if (sku !== "" && ocupadas.has(sku.trim().toUpperCase())) {
      return sku;
    }
  }
  return null;
}
