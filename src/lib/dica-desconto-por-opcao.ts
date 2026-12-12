import {
  type VarianteDeVitrine,
  algumGrupoSemEstoque,
  ehPrecoValido,
  opcoesAtivasDoGrupoPrincipal,
  precoEfetivoDaVariante,
  varianteTemEstoque,
} from "./preco-de-vitrine";

interface VarianteParaDicaDeDesconto extends VarianteDeVitrine {
  value: string;
}

interface EntradaDaDicaDeDesconto {
  preco: number;
  precoOriginal?: number | null;
  variacoes?: readonly VarianteParaDicaDeDesconto[];
}

interface DicaDeDescontoPorOpcao {
  opcao: string;
  esgotada: boolean;
  texto: string;
}

/**
 * Dica exibida junto da prévia da promoção no formulário do produto quando o
 * desconto ("De" maior que o preço) só aparece por causa de uma opção mais
 * barata do grupo principal. Reaproveita o mesmo conjunto de opções ativas,
 * preço efetivo e critério de estoque de `precoDeVitrine` / `precosPossiveis`.
 */
export function dicaDoDescontoPorOpcao({
  preco,
  precoOriginal,
  variacoes,
}: EntradaDaDicaDeDesconto): DicaDeDescontoPorOpcao | null {
  if (!ehPrecoValido(preco) || !ehPrecoValido(precoOriginal)) return null;
  const baseC = Math.round(preco * 100);
  const origC = Math.round(precoOriginal * 100);
  if (!Number.isFinite(baseC) || !Number.isFinite(origC) || origC <= 0) {
    return null;
  }

  const { grupos, principais } = opcoesAtivasDoGrupoPrincipal(variacoes);
  if (principais.length === 0) return null;
  // Produto esgotado por inteiro: a vitrine deixa de olhar estoque ao escolher
  // o preço (mostra "Esgotado" por cima), então nenhuma opção "segura" a promoção.
  if (algumGrupoSemEstoque(grupos)) return null;

  const opcoes = principais
    .map((variante) => ({
      variante,
      centavos: Math.round(precoEfetivoDaVariante(variante, preco) * 100),
    }))
    .filter((item) => Number.isFinite(item.centavos));
  if (opcoes.length === 0) return null;

  const menorC = Math.min(...opcoes.map((item) => item.centavos));
  if (menorC >= baseC || origC <= menorC) return null;

  // Quando o próprio preço base já é menor que o "De", o desconto só depende
  // de uma opção mais barata se nenhuma opção no preço base (ou acima dele)
  // oferecer desconto e existir opção cara que apagaria a promoção.
  if (origC > baseC) {
    const algumaNaoBarataTemDesconto = opcoes.some(
      (item) => item.centavos >= baseC && item.centavos < origC,
    );
    const algumaSemDesconto = opcoes.some((item) => item.centavos >= origC);
    if (algumaNaoBarataTemDesconto || !algumaSemDesconto) return null;
  }

  const baratasComDesconto = opcoes.filter(
    (item) => item.centavos < baseC && item.centavos < origC,
  );
  if (baratasComDesconto.length === 0) return null;

  const comEstoque = baratasComDesconto.filter((item) =>
    varianteTemEstoque(item.variante),
  );
  const candidatas = comEstoque.length > 0 ? comEstoque : baratasComDesconto;
  const menorDasCandidatas = Math.min(
    ...candidatas.map((item) => item.centavos),
  );
  const escolhida = candidatas.find(
    (item) => item.centavos === menorDasCandidatas,
  );
  if (!escolhida) return null;

  const opcao = (escolhida.variante.value ?? "").trim();
  if (opcao === "") return null;

  const esgotada = comEstoque.length === 0;
  return {
    opcao,
    esgotada,
    texto: esgotada
      ? `Agora a loja não mostra esta promoção: a opção ${opcao} está esgotada.`
      : `Este desconto só aparece enquanto a opção ${opcao} tiver estoque.`,
  };
}
