// As regras de nome de categoria do painel (`src/hooks/useCategories.ts`, criar;
// `src/lib/gestao-de-categorias.ts`), para o carregador do catálogo.
//
// É uma CÓPIA porque o original importa pelo apelido "@/", que o Node não
// resolve fora do app. `tests/front/catalogo-categoria.test.ts` compara as duas
// nome por nome: mudou a regra lá, ele reprova aqui.

/** O limite de letras que o banco impõe ao nome. */
const LIMITE_DO_NOME = 80;

/** A régua da vitrine para "é a mesma categoria": não tira acento. */
export function chaveDaCategoria(nome: string): string {
  return nome.trim().toLowerCase();
}

/** O endereço da categoria. O banco tem nome único E endereço único. */
export function slugDaCategoria(nome: string): string {
  return nome
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
}

/** Por que este nome não pode virar categoria, ou `null` se pode. */
export function erroDaCategoria(nome: string): string | null {
  const chave = chaveDaCategoria(nome);
  if (chave === "todas" || chave === "all") {
    return `a categoria "${nome.trim()}" é o nome do filtro que mostra todos os produtos`;
  }
  const limpo = nome.trim().replace(/\s+/g, " ");
  if (limpo === "") return "categoria sem nome";
  if (Array.from(limpo).length > LIMITE_DO_NOME) {
    return `o nome da categoria passa de ${LIMITE_DO_NOME} letras`;
  }
  if (slugDaCategoria(limpo) === "") {
    return `a categoria "${limpo}" precisa de uma letra de A a Z ou um número`;
  }
  return null;
}
