/* eslint-disable security/detect-object-injection -- `nome` só é lido depois de Object.hasOwn(cadastro, nome): vem da lista de ensaio da política, nunca de entrada externa. */
import { RE_SENTINELA } from "../../scripts/frota/cadastro-da-loja.mjs";

/**
 * A regra da lista de ENSAIO do portão (politica.json `lojasSemBackendGerenciado`),
 * pura para poder ser provada com dados sintéticos. Uma única cópia, usada por
 * tests/frota_conferir_test.ts (a política de verdade) e por
 * tests/frota_cadastro_da_loja_test.ts (o que o cadastro `--ensaio` grava):
 * as duas réguas não podem divergir.
 *
 * Devolve os problemas em texto (lista vazia = a lista é segura). Uma loja
 * nessa lista SAI da conferência de banco e functions do portão
 * (publicar-release.mjs), então só entra quem
 * `scripts/frota/cadastro-da-loja.mjs --ensaio` gravaria. Para CADA item:
 *  (a) o nome casa o RE_SENTINELA exato (`ikcous-sentinela-1` a `-99`; o começo
 *      do nome não basta);
 *  (b) o nome é uma chave do cadastro (lojas.json) e o ref do item é o ref que
 *      o cadastro tem para ela (a lista fica amarrada ao cadastro);
 *  (c) o ref não é de loja real: nem os de `refsReais` (IKCOUS, Savy, nunca
 *      dormem) nem o de qualquer entrada do cadastro cujo nome não seja sentinela.
 * Item que não é objeto, sem nome ou sem ref em texto reprova (falha fechada).
 * LIMITE: a trava só enxerga o que está no cadastro. Quem gravar na lista, com
 * nome de sentinela, o ref de uma loja real que NÃO está no lojas.json, junto
 * com uma entrada falsa de sentinela com esse mesmo ref no lojas.json, passa
 * aqui; essa entrada aparece no diff do PR e é a revisão que a barra.
 */
export function problemasDaListaDeEnsaio(
  lista: unknown,
  { lojas, refsReais }: { lojas: unknown; refsReais: string[] },
): string[] {
  if (!Array.isArray(lista))
    return ["lojasSemBackendGerenciado não é uma lista"];
  const cadastro = (lojas ?? {}) as Record<
    string,
    { ref?: string } | undefined
  >;
  const protegidos = new Set<string | undefined>(refsReais);
  for (const [nome, loja] of Object.entries(cadastro))
    if (!RE_SENTINELA.test(nome)) protegidos.add(loja?.ref);
  const problemas: string[] = [];
  for (const item of lista) {
    const nome = item?.nome;
    const ref = item?.ref;
    if (typeof nome !== "string" || typeof ref !== "string") {
      problemas.push(`item sem nome e ref em texto: ${JSON.stringify(item)}`);
      continue;
    }
    if (!RE_SENTINELA.test(nome))
      problemas.push(`${nome} não é uma sentinela (${RE_SENTINELA})`);
    if (!Object.hasOwn(cadastro, nome) || cadastro[nome]?.ref !== ref)
      problemas.push(
        `${nome} não está no cadastro lojas.json com o ref ${ref}`,
      );
    if (protegidos.has(ref))
      problemas.push(`${nome} tem o ref de uma loja real (${ref})`);
  }
  return problemas;
}
