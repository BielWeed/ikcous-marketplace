import {
  AlertTriangle,
  Loader2,
  Minus,
  PackageSearch,
  Plus,
} from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import {
  BuscaDeProduto,
  type PaginaDeProdutosEncontrados,
  type ProdutoEncontradoNaBusca,
} from "@/components/admin/pdv/BuscaDeProduto";
import type { AcaoDaVenda } from "@/hooks/useVendaPresencial";
import { formatarReais } from "@/lib/devolucao";
import { rotuloDaPecaEntregue } from "@/lib/devolucao-troca";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import type { ItemDevolvido, PecaParaEntregar } from "@/types/devolucao";

// A busca do PDV entra ESTATICA: a tela de Devoluções já é um chunk do painel carregado sob demanda. Um `lazy()` aqui criava
// mais uma importação dinâmica, e o Vite guarda a lista de arquivos de TODA importação dinâmica no chunk de entrada que
// qualquer visitante baixa (PR #2280: +0,45 kB no teto da vitrine).

/** A peça que a lojista escolheu entregar, com o que a tela mostra dela. */
export interface PecaEscolhidaNaTroca extends PecaParaEntregar {
  produto: string;
  tamanho: string | null;
  /** Preço de venda de UMA unidade (o da variação, se tiver). */
  preco: number;
  /** Quanto havia no estoque quando a tela leu. */
  estoque: number;
}

interface TamanhoDaOpcao {
  id: string;
  valor: string;
  preco: number;
  estoque: number;
}

interface ProdutoDaOpcao {
  id: string;
  nome: string;
  preco: number;
  /** Estoque do produto SEM tamanho (só vale quando `tamanhos` está vazio). */
  estoque: number;
  /** Só os tamanhos LIGADOS, na ordem em que a loja os cadastrou. */
  tamanhos: TamanhoDaOpcao[];
}

type Leitura =
  | { estado: "lendo" }
  | { estado: "erro" }
  | { estado: "pronto"; produtos: ProdutoDaOpcao[] };

const CHIP =
  "min-h-11 rounded-lg border border-solid px-3 text-[11px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const ROTULO =
  "mb-1.5 block text-[11px] font-black uppercase tracking-[0.2em] text-zinc-500";
const TAMANHO_DA_PAGINA = 8;
/** O teto do servidor por peça (`quantidade` de 1 a 999). */
const QUANTIDADE_MAXIMA = 999;
/** O teto do servidor para a lista `p_entregues` (20261683000000: até 20 linhas). */
const PECAS_MAXIMAS = 20;

/** Produto + tamanho: o servidor agrupa por este par, a tela também. */
const chaveDaPeca = (peca: {
  product_id: string;
  variant_id: string | null;
}): string => `${peca.product_id}:${peca.variant_id ?? ""}`;

const numeroOuZero = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

/**
 * Lê os produtos devolvidos e os tamanhos LIGADOS deles. Produto excluído ou
 * desligado não entra: o servidor recusaria a troca com ele.
 */
async function lerProdutosDevolvidos(
  ids: readonly string[],
): Promise<ProdutoDaOpcao[]> {
  if (ids.length === 0) return [];
  const [produtos, variacoes] = await aguardarComPrazo(
    Promise.all([
      supabase
        .from("produtos")
        .select("id, nome, preco_venda, estoque, ativo, deleted_at")
        .in("id", [...ids]),
      supabase
        .from("product_variants")
        .select(
          "id, product_id, value, price_override, stock_increment, active",
        )
        .in("product_id", [...ids])
        .order("created_at", { ascending: true }),
    ]),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    () => erroDeConsultaSemResposta(),
  );
  if (produtos.error || variacoes.error) {
    throw produtos.error ?? variacoes.error;
  }
  const linhasDeVariacao = (variacoes.data ?? []) as Array<{
    id: string;
    product_id: string;
    value: string;
    price_override: number | null;
    stock_increment: number | null;
    active: boolean | null;
  }>;
  const linhasDeProduto = (produtos.data ?? []) as Array<{
    id: string;
    nome: string;
    preco_venda: number | null;
    estoque: number | null;
    ativo: boolean | null;
    deleted_at: string | null;
  }>;
  return ids.flatMap((id) => {
    const p = linhasDeProduto.find((linha) => linha.id === id);
    if (!p || p.ativo !== true || p.deleted_at !== null) return [];
    const preco = numeroOuZero(p.preco_venda);
    return [
      {
        id: p.id,
        nome: p.nome,
        preco,
        estoque: numeroOuZero(p.estoque),
        tamanhos: linhasDeVariacao
          .filter((v) => v.product_id === id && v.active === true)
          .map((v) => ({
            id: v.id,
            valor: v.value,
            // Override ZERO é preço legítimo: só cai no do produto se for nulo.
            preco: v.price_override ?? preco,
            estoque: numeroOuZero(v.stock_increment),
          })),
      },
    ];
  });
}

/** A busca do "Outro produto": só produtos ATIVOS (o servidor recusa o desligado). */
async function buscarProdutosAtivos(
  termo: string,
  pagina: number,
): Promise<PaginaDeProdutosEncontrados> {
  const { data, error } = await aguardarComPrazo(
    Promise.resolve(
      supabase.rpc("get_admin_products_paged", {
        p_search: termo,
        p_category: "all",
        p_status: "active",
        p_stock: "all",
        p_page: pagina,
        p_page_size: TAMANHO_DA_PAGINA,
      }),
    ),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    () => erroDeConsultaSemResposta(),
  );
  if (error) throw error;
  const bruto = (data ?? {}) as { data?: unknown; total_count?: unknown };
  const produtos = (
    Array.isArray(bruto.data) ? bruto.data : []
  ) as ProdutoEncontradoNaBusca[];
  const total = Number(bruto.total_count);
  return { produtos, total: Number.isFinite(total) ? total : produtos.length };
}

/**
 * Na TROCA, as peças que a loja entrega à cliente (20261683000000): saem do
 * estoque quando a devolução conclui. Primeiro os tamanhos de cada produto
 * devolvido (tamanho sem estoque fica desligado); "Outro produto" abre a busca
 * do PDV. A diferença de preço só informa: quem combina é a lojista.
 *
 * Mais de uma peça (LOTE-776): o tamanho de um produto devolvido TROCA a peça
 * daquele produto (M -> G continua sendo mudar de ideia, nunca duas peças); a
 * busca ACRESCENTA uma peça (ou troca a do mesmo produto e tamanho). Cada uma
 * tem a sua quantidade e o seu "Tirar"; vão todas em `p_entregues` (até 20).
 */
export function PecaEntregueNaTroca({
  itens,
  valorDevolvido,
  escolhidas,
  onEscolher,
  ocupado,
}: Readonly<{
  /** Só os itens que VOLTARAM (quem chama tira o "Não veio"). */
  itens: readonly ItemDevolvido[];
  /** O que a cliente pagou pelas peças que voltaram (a parte delas no `valor_itens`). */
  valorDevolvido: number;
  escolhidas: readonly PecaEscolhidaNaTroca[];
  onEscolher: (pecas: PecaEscolhidaNaTroca[]) => void;
  ocupado: boolean;
}>): ReactElement {
  const idDaLinha = useId();
  const idsDevolvidos = Array.from(
    new Set(
      itens
        .map((item) => item.product_id)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  );
  const chaveDosIds = idsDevolvidos.join(",");
  const [leitura, setLeitura] = useState<Leitura>({ estado: "lendo" });
  const [rodada, setRodada] = useState(0);
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const rodadaDaBusca = useRef(0);

  useEffect(() => {
    let vale = true;
    setLeitura({ estado: "lendo" });
    void (async () => {
      try {
        const produtos = await lerProdutosDevolvidos(
          chaveDosIds === "" ? [] : chaveDosIds.split(","),
        );
        if (vale) setLeitura({ estado: "pronto", produtos });
      } catch {
        if (vale) setLeitura({ estado: "erro" });
      }
    })();
    return () => {
      vale = false;
    };
  }, [chaveDosIds, rodada]);

  // Quantidade sugerida: as unidades que VOLTARAM daquele produto (camiseta por
  // camiseta; o "Não veio" já ficou de fora); peça de outro produto sugere o
  // que FALTA cobrir: as unidades que voltaram menos as das peças que ficam na
  // lista (piso 1). Sem isto, 2 Blusas voltavam, a Blusa G levava 2 e a Calça
  // acrescentada sugeria 2 de novo: 4 saíam do estoque por 2 devolvidas.
  const sugeridaPara = (
    productId: string,
    queFicam: readonly PecaEscolhidaNaTroca[],
  ): number => {
    const doProduto = itens
      .filter((item) => item.product_id === productId)
      .reduce((soma, item) => soma + item.quantidade, 0);
    if (doProduto > 0) return Math.max(1, Math.trunc(doProduto) || 1);
    const todas = itens.reduce((soma, item) => soma + item.quantidade, 0);
    const jaEscolhidas = queFicam.reduce(
      (soma, peca) => soma + peca.quantidade,
      0,
    );
    return Math.max(1, Math.trunc(todas - jaEscolhidas) || 1);
  };
  // `doProduto`: o chip de um produto devolvido troca a peça DAQUELE produto;
  // a busca só troca a do mesmo produto e tamanho (senão, acrescenta).
  const escolher = (
    peca: Omit<PecaEscolhidaNaTroca, "quantidade">,
    doProduto: boolean,
  ): boolean => {
    setAviso(null);
    if (peca.estoque <= 0) {
      const nome = [peca.produto, peca.tamanho ?? ""]
        .filter((parte) => parte.trim() !== "")
        .join(" ");
      setAviso(`Não há ${nome} no estoque. Escolha outra peça.`);
      return false;
    }
    const substitui = (atual: PecaEscolhidaNaTroca) =>
      doProduto
        ? atual.product_id === peca.product_id
        : chaveDaPeca(atual) === chaveDaPeca(peca);
    const nova: PecaEscolhidaNaTroca = {
      ...peca,
      quantidade: Math.min(
        sugeridaPara(
          peca.product_id,
          escolhidas.filter((atual) => !substitui(atual)),
        ),
        peca.estoque,
        QUANTIDADE_MAXIMA,
      ),
    };
    // A nova fica no lugar da que ela substitui (a ordem da lista não pula).
    const lista: PecaEscolhidaNaTroca[] = [];
    let colocada = false;
    for (const atual of escolhidas) {
      if (!substitui(atual)) {
        lista.push(atual);
      } else if (!colocada) {
        lista.push(nova);
        colocada = true;
      }
    }
    if (!colocada) {
      if (lista.length >= PECAS_MAXIMAS) {
        setAviso(
          `Uma troca leva até ${PECAS_MAXIMAS} peças diferentes. Tire uma antes de escolher outra.`,
        );
        return false;
      }
      lista.push(nova);
    }
    onEscolher(lista);
    return true;
  };

  // Os produtos que a busca mostrou: o tamanho da peça escolhida é o `value`
  // da variação (o mesmo que o servidor devolve), não o rótulo "Tamanho G".
  const vistosNaBusca = useRef(new Map<string, ProdutoEncontradoNaBusca>());
  const buscarProdutos = useCallback(async (termo: string, pagina: number) => {
    const minha = ++rodadaDaBusca.current;
    const resultado = await buscarProdutosAtivos(termo, pagina);
    // Resposta atrasada de uma busca anterior: não troca a lista da tela.
    if (minha !== rodadaDaBusca.current) return { produtos: [], total: 0 };
    for (const produto of resultado.produtos) {
      vistosNaBusca.current.set(produto.id, produto);
    }
    return resultado;
  }, []);

  // A busca do PDV "adiciona ao cupom"; aqui, adicionar = escolher a peça.
  function despachar(acao: AcaoDaVenda): void {
    if (acao.tipo !== "item_adicionado_manualmente") return;
    const { item } = acao;
    const variacao = item.variantId
      ? vistosNaBusca.current
          .get(item.productId)
          ?.product_variants.find((v) => v.id === item.variantId)
      : undefined;
    const escolheu = escolher(
      {
        product_id: item.productId,
        variant_id: item.variantId,
        produto: item.nome,
        tamanho: item.variantId ? (variacao?.value ?? item.variacao) : null,
        preco: item.preco,
        estoque: item.estoque,
      },
      false,
    );
    // Sem estoque, a busca fica aberta com o aviso: a lojista escolhe outra.
    if (escolheu) setBuscando(false);
  }

  // A SOMA das peças entregues contra o que voltou.
  const diferenca =
    escolhidas.length === 0
      ? 0
      : escolhidas.reduce(
          (soma, peca) => soma + Math.round(peca.preco * peca.quantidade * 100),
          0,
        ) - Math.round(valorDevolvido * 100);
  const textoDaDiferenca = (centavos: number, comparacao: string) =>
    escolhidas.length > 1
      ? `As peças entregues custam ${formatarReais(centavos / 100)} ${comparacao} que as devolvidas: combine a diferença com a cliente.`
      : `A peça entregue custa ${formatarReais(centavos / 100)} ${comparacao} que a devolvida: combine a diferença com a cliente.`;

  const mudarQuantidade = (chave: string, delta: 1 | -1) => {
    onEscolher(
      escolhidas.map((peca) =>
        chaveDaPeca(peca) === chave
          ? {
              ...peca,
              quantidade: Math.min(
                Math.max(1, peca.quantidade + delta),
                Math.max(1, Math.min(peca.estoque, QUANTIDADE_MAXIMA)),
              ),
            }
          : peca,
      ),
    );
  };
  const mesmaPecaEscolhida = (productId: string) =>
    escolhidas.some(
      (peca) => peca.product_id === productId && peca.variant_id === null,
    );
  const tirar = (chave: string) => {
    setAviso(null);
    onEscolher(escolhidas.filter((peca) => chaveDaPeca(peca) !== chave));
  };

  return (
    <fieldset data-testid="peca-entregue-na-troca" className="space-y-3">
      <legend className={ROTULO}>Peça entregue na troca</legend>
      <p className="text-[11px] leading-relaxed text-zinc-500">
        Escolha a peça que a cliente leva. Ela sai do estoque quando você
        concluir.
      </p>

      {leitura.estado === "lendo" && (
        <p className="flex items-center gap-2 text-[11px] text-zinc-400">
          <Loader2 className="size-3.5 animate-spin" />
          Lendo os tamanhos em estoque…
        </p>
      )}

      {leitura.estado === "erro" && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-amber-400">
          <span>Não deu para ler os tamanhos do produto.</span>
          <button
            type="button"
            onClick={() => setRodada((r) => r + 1)}
            className="min-h-11 rounded-lg border border-solid border-admin-border px-3 font-bold text-zinc-200 hover:bg-white/10"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {leitura.estado === "pronto" && leitura.produtos.length === 0 && (
        <p className="text-[11px] leading-relaxed text-zinc-400">
          O produto devolvido está desligado ou foi excluído. Escolha a peça em
          "Outro produto".
        </p>
      )}

      {leitura.estado === "pronto" &&
        leitura.produtos.map((produto) => (
          <div key={produto.id} className="space-y-1.5">
            <p className="truncate text-xs font-bold text-white">
              {produto.nome}
            </p>
            <div
              role="group"
              aria-label={`Tamanhos de ${produto.nome}`}
              className="flex flex-wrap gap-1.5"
            >
              {produto.tamanhos.length > 0 ? (
                produto.tamanhos.map((t) => {
                  const marcado = escolhidas.some(
                    (peca) =>
                      peca.product_id === produto.id &&
                      peca.variant_id === t.id,
                  );
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={marcado}
                      disabled={ocupado || t.estoque <= 0}
                      title={
                        t.estoque <= 0
                          ? "Sem estoque"
                          : `${t.estoque} em estoque`
                      }
                      onClick={() =>
                        escolher(
                          {
                            product_id: produto.id,
                            variant_id: t.id,
                            produto: produto.nome,
                            tamanho: t.valor,
                            preco: t.preco,
                            estoque: t.estoque,
                          },
                          true,
                        )
                      }
                      className={cn(
                        CHIP,
                        marcado
                          ? "border-solid border-foreground bg-admin-hover text-foreground"
                          : "border-admin-border text-zinc-300 hover:text-white",
                      )}
                    >
                      {t.valor}
                      <span className="sr-only">
                        {t.estoque <= 0
                          ? " (sem estoque)"
                          : ` (${t.estoque} em estoque)`}
                      </span>
                    </button>
                  );
                })
              ) : (
                <button
                  type="button"
                  aria-pressed={mesmaPecaEscolhida(produto.id)}
                  disabled={ocupado || produto.estoque <= 0}
                  onClick={() =>
                    escolher(
                      {
                        product_id: produto.id,
                        variant_id: null,
                        produto: produto.nome,
                        tamanho: null,
                        preco: produto.preco,
                        estoque: produto.estoque,
                      },
                      true,
                    )
                  }
                  className={cn(
                    CHIP,
                    mesmaPecaEscolhida(produto.id)
                      ? "border-solid border-foreground bg-admin-hover text-foreground"
                      : "border-admin-border text-zinc-300 hover:text-white",
                  )}
                >
                  {produto.estoque <= 0
                    ? "Mesma peça (sem estoque)"
                    : `Mesma peça (${produto.estoque} em estoque)`}
                </button>
              )}
            </div>
          </div>
        ))}

      <button
        type="button"
        aria-expanded={buscando}
        disabled={ocupado}
        onClick={() => {
          setAviso(null);
          setBuscando((b) => !b);
        }}
        className="flex min-h-11 items-center gap-2 rounded-lg border border-solid border-admin-border px-3 text-[11px] font-bold text-zinc-200 hover:bg-white/10 disabled:opacity-50"
      >
        <PackageSearch className="size-4" />
        Outro produto
      </button>

      {buscando && (
        <div
          data-testid="busca-da-peca-entregue"
          className="rounded-xl border border-admin-border p-2"
        >
          <BuscaDeProduto
            despachar={despachar}
            buscarProdutos={buscarProdutos}
            visivel={buscando}
          />
        </div>
      )}

      {aviso && (
        <p
          role="alert"
          className="flex items-start gap-2 text-xs font-medium text-amber-400"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {aviso}
        </p>
      )}

      {escolhidas.length > 0 && (
        <div
          data-testid="peca-entregue-escolhida"
          className="space-y-2 rounded-xl border border-admin-border bg-zinc-950/40 p-3"
        >
          {escolhidas.map((peca, indice) => {
            const chave = chaveDaPeca(peca);
            // Os botões de cada linha dizem ao leitor de tela DE QUAL peça são.
            const idDoRotulo = `${idDaLinha}-${indice}`;
            return (
              <div
                key={chave}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
              >
                <p id={idDoRotulo} className="text-xs font-bold text-white">
                  Sai do estoque: {rotuloDaPecaEntregue(peca)}
                </p>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Uma peça a menos"
                    aria-describedby={idDoRotulo}
                    disabled={ocupado || peca.quantidade <= 1}
                    onClick={() => mudarQuantidade(chave, -1)}
                    className={cn(CHIP, "border-admin-border text-zinc-200")}
                  >
                    <Minus className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Uma peça a mais"
                    aria-describedby={idDoRotulo}
                    disabled={
                      ocupado ||
                      peca.quantidade >=
                        Math.min(peca.estoque, QUANTIDADE_MAXIMA)
                    }
                    onClick={() => mudarQuantidade(chave, 1)}
                    className={cn(CHIP, "border-admin-border text-zinc-200")}
                  >
                    <Plus className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="tirar-peca-entregue"
                    aria-describedby={idDoRotulo}
                    disabled={ocupado}
                    onClick={() => tirar(chave)}
                    className={cn(CHIP, "border-admin-border text-zinc-200")}
                  >
                    Tirar
                  </button>
                </div>
              </div>
            );
          })}
          {diferenca !== 0 && (
            <p
              data-testid="diferenca-da-troca"
              className="text-[11px] leading-relaxed text-zinc-400"
            >
              {diferenca > 0
                ? textoDaDiferenca(diferenca, "a mais")
                : textoDaDiferenca(-diferenca, "a menos")}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
