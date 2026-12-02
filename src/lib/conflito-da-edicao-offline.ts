/**
 * Edição de produto feita SEM internet: o que fazer quando, na volta da rede, a
 * versão do produto no servidor (`ultima_atualizacao`) já não é a que a tela
 * viu ao editar.
 *
 * A versão avança a CADA UPDATE em `produtos` -- inclusive o que a venda faz ao
 * descontar o estoque. Exigir a versão inteira descartava a digitação da
 * lojista por causa de uma venda que não tocou em nada do que ela editou
 * (caça de 02/12/2026, achado 2). Aqui a comparação é por CAMPO: a fila guarda,
 * ao enfileirar, o valor que a tela via de cada campo editado (`baseCampos`);
 * na volta da rede, só é conflito o campo cujo valor no servidor já não é esse.
 *
 * Duas exceções, por segurança:
 * - `stock` e `sold` são números que a VENDA calcula: o valor digitado é
 *   absoluto e de antes das vendas, então com a versão andada nunca se regrava,
 *   nem que o número do servidor pareça igual (vendeu 1 e repôs 1);
 * - sem `baseCampos` (edição guardada por versão antiga do app) não há como
 *   provar que o campo não mudou: é conflito;
 * - e a exceção da exceção: campo cujo valor no servidor JÁ é o digitado (menos
 *   estoque e vendidos) não conflita, porque regravar o mesmo valor não desfaz
 *   nada (a edição já foi aplicada e a resposta se perdeu na rede).
 *
 * Tudo aqui é puro: a leitura do servidor e a gravação ficam em `useProducts`.
 */
import { reaisComEspacoComum } from "@/lib/utils";
import type { Product } from "@/types";

/** Campo que a venda recalcula: com a versão andada, nunca é regravado. */
export const CAMPOS_QUE_A_VENDA_MEXE: readonly string[] = ["stock", "sold"];

// Os campos do produto que a fila offline sabe gravar (os mesmos de
// `atualizacoesDoProdutoParaBanco`), com o nome que a lojista conhece.
const ROTULOS_DOS_CAMPOS: ReadonlyMap<string, string> = new Map([
  ["name", "nome"],
  ["description", "descrição"],
  ["price", "preço"],
  ["costPrice", "custo"],
  ["originalPrice", "preço de antes"],
  ["stock", "estoque"],
  ["estoqueMinimo", "estoque mínimo"],
  ["category", "categoria"],
  ["images", "fotos"],
  ["isActive", "produto ativo"],
  ["isBestseller", "mais vendido"],
  ["freeShipping", "frete grátis"],
  ["metaTitle", "título para busca"],
  ["metaDescription", "descrição para busca"],
  ["tags", "etiquetas"],
  ["sold", "vendidos"],
  ["sku", "código"],
  ["codigoBarras", "código de barras"],
  ["weightKg", "peso"],
  ["widthCm", "largura"],
  ["heightCm", "altura"],
  ["lengthCm", "comprimento"],
]);

export const MOTIVO_SEM_BASE_DOS_CAMPOS =
  "não foi possível conferir o que mudou no produto desde a sua edição";
export const MOTIVO_REGRA_DO_PRODUTO =
  "com o que mudou no produto em outro lugar, estes valores já não combinam";

/** Os campos que a edição realmente manda (valor `undefined` = "não mexi"). */
export function camposDaEdicao(updates: Partial<Product>): string[] {
  return Object.entries(updates)
    .filter(
      ([chave, valor]) => valor !== undefined && ROTULOS_DOS_CAMPOS.has(chave),
    )
    .map(([chave]) => chave);
}

/**
 * A base dos campos editados: o valor que a tela mostrava de cada um quando a
 * lojista começou a editar. Reeditar funde os patches e MANTÉM a base de quem
 * já a tinha (a lista já mostra o valor otimista da primeira edição); campo
 * novo ganha o valor de agora. Sem o produto à mão, o campo novo fica sem base
 * (e vira conflito na volta da rede, em vez de passar sem prova).
 * `undefined` vira `null` para sobreviver ao JSON do armazenamento.
 */
export function baseDosCamposEditados(
  produtoNaTela: Partial<Product> | null | undefined,
  updates: Partial<Product>,
  baseAnterior?: Record<string, unknown>,
): Record<string, unknown> {
  const base = new Map<string, unknown>(Object.entries(baseAnterior ?? {}));
  if (!produtoNaTela) return Object.fromEntries(base);
  const naTela = new Map<string, unknown>(Object.entries(produtoNaTela));
  for (const chave of camposDaEdicao(updates)) {
    if (!base.has(chave)) base.set(chave, naTela.get(chave) ?? null);
  }
  return Object.fromEntries(base);
}

function mesmoValor(a: unknown, b: unknown): boolean {
  const esquerda = a === undefined ? null : a;
  const direita = b === undefined ? null : b;
  if (typeof esquerda === "object" || typeof direita === "object") {
    return JSON.stringify(esquerda) === JSON.stringify(direita);
  }
  return esquerda === direita;
}

/**
 * Os campos da edição que NÃO se pode gravar sobre a versão atual do servidor:
 * os que a venda calcula, os que não têm base e os que já não valem o que a
 * tela via. Fora do conflito, além dos que não mudaram: o campo que o servidor
 * já tem igual ao digitado (exceto estoque e vendidos). Vazio = a edição é
 * segura.
 */
export function camposEmConflito(
  updates: Partial<Product>,
  baseCampos: Record<string, unknown> | undefined,
  produtoDoServidor: Partial<Product>,
): string[] {
  const base = new Map<string, unknown>(Object.entries(baseCampos ?? {}));
  const doServidor = new Map<string, unknown>(
    Object.entries(produtoDoServidor),
  );
  const digitado = new Map<string, unknown>(Object.entries(updates));
  return camposDaEdicao(updates).filter((chave) => {
    if (CAMPOS_QUE_A_VENDA_MEXE.includes(chave)) return true;
    // O servidor já tem o valor digitado (a gravação foi feita e a resposta se
    // perdeu na rede, ou outra aba digitou o mesmo): regravar o mesmo valor não
    // desfaz nada de ninguém, e acusar conflito seria um falso "NÃO foi
    // aplicada" sobre uma edição que está aplicada.
    if (mesmoValor(digitado.get(chave), doServidor.get(chave))) return false;
    if (!base.has(chave)) return true;
    return !mesmoValor(base.get(chave), doServidor.get(chave));
  });
}

function rotuloDoCampo(chave: string): string {
  return ROTULOS_DOS_CAMPOS.get(chave) ?? chave;
}

export function motivoPorCampos(campos: readonly string[]): string {
  return `o produto mudou em outro lugar e a edição mexe em ${campos
    .map(rotuloDoCampo)
    .join(", ")}, que podem ter mudado`;
}

function valorDigitado(chave: string, valor: unknown): string {
  if (valor === null || valor === "") return "vazio";
  if (typeof valor === "boolean") return valor ? "sim" : "não";
  if (typeof valor === "number") {
    return ["price", "costPrice", "originalPrice"].includes(chave)
      ? reaisComEspacoComum(valor)
      : String(valor);
  }
  if (Array.isArray(valor)) {
    return chave === "images"
      ? `${valor.length} ${valor.length === 1 ? "foto" : "fotos"}`
      : valor.join(", ") || "nenhuma";
  }
  const texto = String(valor);
  return `"${texto.length > 60 ? `${texto.slice(0, 57)}...` : texto}"`;
}

/**
 * O aviso que fica na tela: o que NÃO subiu, por quê, e o que ela digitou
 * (a única cópia está neste aparelho; sem os valores ela não teria como
 * refazer a edição).
 */
export function mensagemDoConflitoDaEdicao(
  nomeDoProduto: string,
  updates: Partial<Product>,
  motivo: string,
): string {
  const digitado = new Map<string, unknown>(Object.entries(updates));
  const lista = camposDaEdicao(updates)
    .map(
      (chave) =>
        `${rotuloDoCampo(chave)} ${valorDigitado(chave, digitado.get(chave))}`,
    )
    .join(", ");
  return `A edição offline do produto ${nomeDoProduto} NÃO foi aplicada: ${motivo}. Você tinha digitado: ${lista}. Ela continua guardada neste aparelho. Para refazer, descarte esta edição e edite de novo.`;
}
