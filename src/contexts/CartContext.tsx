import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import type { OrigemDaEscolhaDoFrete } from "@/lib/auto-selecao-de-frete";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import {
  type CatalogoLido,
  aplicarCatalogoAoCarrinho,
  avisosDoCarrinho,
  montarCatalogo,
} from "@/lib/catalogo-do-carrinho";
import { haChaveDoPedidoVigente } from "@/lib/chave-do-pedido";
import { liberarCopiasPorProduto } from "@/lib/copias-por-produto";
import type { OrigemDaEscolhaDoEndereco } from "@/lib/endereco-de-entrega";
import {
  chaveDaLinha,
  chaveDoItem,
  estoqueDaLinha,
  normalizarChave,
  separarChave,
} from "@/lib/escolhas-do-item";
// FRETE V2/V3 (frentes B 03/09 e T3 23/09): o preço FINAL de cada opção
// (grátis/desconto já aplicados) é a fonte única em estrategias-de-frete.ts
// -- local calcula aqui (mesmo preset de sempre); nacional só EXIBE o que a
// edge já mandou pronto (a opção escolhida É a fonte, contrato §3).
import { economiaDaOpcao, precoFinalDaOpcao } from "@/lib/estrategias-de-frete";
import { ehRetiradaNaLoja } from "@/lib/guarda-de-frete";
import { lerEmPaginas } from "@/lib/ler-em-paginas";
import {
  AVISO_DO_TETO_DE_LINHAS,
  AVISO_DO_TETO_POR_ITEM,
  ID_DO_AVISO_DO_TETO_DE_LINHAS,
  MAX_ITEM_QUANTITY,
  MAX_LINHAS_DO_CARRINHO,
} from "@/lib/limite-de-quantidade";
import { confirmarListaVaziaDaConta } from "@/lib/lista-vazia-da-conta";
import { mapProductFromDB } from "@/lib/mappers";
import {
  PRAZO_DE_GRAVAR_O_CARRINHO_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { precoVendido } from "@/lib/preco-vendido";
import {
  lerRascunhoDoCheckout,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { limparRetiradaEscolhida } from "@/lib/retirada-escolhida";
import { supabase } from "@/lib/supabase";
import { textoSoRestam } from "@/lib/texto-estoque-baixo";
import type { CartItem, Product, ShippingOption } from "@/types";
import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { toast } from "sonner";
import { z } from "zod";

/** "Apenas N unidades disponíveis" com concordância: "Só resta 1 unidade
 *  disponível" no singular. */
function unidadesDisponiveis(estoque: number): string {
  return estoque === 1
    ? `${textoSoRestam(1)} unidade disponível`
    : `Apenas ${estoque} unidades disponíveis`;
}

/** O aviso do teto de 100 linhas leva id fixo: o "comprar de novo" pode recusar
 *  vários itens seguidos, e o mesmo aviso aparece uma vez só, não empilhado. */
function avisarTetoDeLinhas() {
  toast.error(AVISO_DO_TETO_DE_LINHAS, { id: ID_DO_AVISO_DO_TETO_DE_LINHAS });
}

/**
 * A regra única de "somar uma unidade ao carrinho", SEM efeito colateral: o
 * mesmo cálculo serve para dizer à vitrine quantas unidades entraram (antes de
 * o React processar o estado) e para o próprio estado. Com duas escolhas
 * separadas vale o menor estoque, já descontado o que as OUTRAS linhas levam
 * da mesma variação.
 */
function somarAoCarrinho(
  prev: CartItem[],
  product: Product,
  qToAdd: number,
  variantId: string | undefined,
  outrasVariantIds: string[],
  variantNames: string | undefined,
): { cart: CartItem[]; entrou: number; aviso: string | null } {
  const chaveDaNova = chaveDoItem({ product, variantId, outrasVariantIds });
  const existingIndex = prev.findIndex(
    (item) => chaveDoItem(item) === chaveDaNova,
  );
  const availableStock = estoqueDaLinha(
    product,
    variantId,
    outrasVariantIds,
    prev.filter((item) => chaveDoItem(item) !== chaveDaNova),
  );

  if (availableStock <= 0) {
    return { cart: prev, entrou: 0, aviso: "Este produto está esgotado." };
  }

  if (existingIndex > -1) {
    const existing = prev[existingIndex];
    const nextQuantity = Math.min(
      existing.quantity + qToAdd,
      availableStock,
      MAX_ITEM_QUANTITY,
    );
    let aviso: string | null = null;
    if (
      nextQuantity === availableStock &&
      existing.quantity + qToAdd > availableStock
    ) {
      aviso = `${unidadesDisponiveis(availableStock)} em estoque.`;
    } else if (
      nextQuantity === MAX_ITEM_QUANTITY &&
      existing.quantity + qToAdd > MAX_ITEM_QUANTITY
    ) {
      // Estoque de sobra, mas o item bateu no teto por pedido: a pessoa
      // precisa saber por que não entrou tudo (antes só ia ao console).
      aviso = AVISO_DO_TETO_POR_ITEM;
    }
    const cart = [...prev];
    cart[existingIndex] = {
      ...existing,
      // O produto que chega é o ATUAL (a cliente acabou de vê-lo na
      // vitrine). Manter a cópia do dia em que o item entrou prendia o
      // carrinho no preço velho: somar a quantidade não o corrigia.
      product,
      quantity: nextQuantity,
      lastModifiedAt: Date.now(),
    };
    return {
      cart,
      entrou: Math.max(nextQuantity - existing.quantity, 0),
      aviso,
    };
  }

  // Linha NOVA (produto/variação que ainda não está no carrinho) acima do teto
  // que o banco aceita por pedido: não entra, e a cliente lê o motivo agora em
  // vez da recusa genérica do servidor no último toque. Somar a uma linha que
  // já existe (ramo acima) não cria linha e segue livre. Carrinho antigo já
  // acima do teto não é cortado aqui: só deixa de crescer.
  if (prev.length >= MAX_LINHAS_DO_CARRINHO) {
    return { cart: prev, entrou: 0, aviso: AVISO_DO_TETO_DE_LINHAS };
  }

  const validatedQuantity = Math.min(qToAdd, availableStock, MAX_ITEM_QUANTITY);
  return {
    cart: [
      ...prev,
      {
        product,
        quantity: validatedQuantity,
        variantId,
        ...(outrasVariantIds.length > 0 ? { outrasVariantIds } : {}),
        variantNames,
        // Carimbo da mutação para a resolução de conflito offline
        lastModifiedAt: Date.now(),
      },
    ],
    entrou: validatedQuantity,
    // O motivo do corte é o limite que de fato mandou: o estoque, ou o teto
    // quando há estoque de sobra (senão "só 800" para quem recebeu 500).
    aviso:
      qToAdd > validatedQuantity
        ? availableStock <= MAX_ITEM_QUANTITY
          ? `${unidadesDisponiveis(availableStock)}.`
          : AVISO_DO_TETO_POR_ITEM
        : null,
  };
}

/**
 * A regra única de "alterar a quantidade de uma linha", SEM efeito colateral:
 * calcula o novo carrinho, o eventual aviso e qual chave esgotou ou atualizou,
 * mantendo o updater de `setCart` 100% puro (StrictMode-safe).
 */
function atualizarQuantidadeNoCarrinho(
  prev: CartItem[],
  productId: string,
  quantity: number,
  chave: string,
): {
  cart: CartItem[];
  aviso: string | null;
  chaveEsgotada: string | null;
  chaveAtualizada: string | null;
} {
  let aviso: string | null = null;
  let chaveEsgotada: string | null = null;
  let chaveAtualizada: string | null = null;

  const cart = prev.flatMap((item) => {
    if (item.product.id === productId && chaveDaLinha(item) === chave) {
      const availableStock = estoqueDaLinha(
        item.product,
        item.variantId,
        item.outrasVariantIds,
        prev.filter((outra) => outra !== item),
      );

      // Estoque que virou 0 não pode virar item com quantidade 0: o
      // seletor trava (o "-" em qtd <= 1, o "+" no max 0), o subtotal
      // do item mostra R$ 0 e a recusa só apareceria no servidor, no
      // fim do checkout. O item sai do carrinho — como já acontecia
      // quando a própria cliente pede quantidade 0 — com tombstone,
      // a mesma mecânica de removeFromCart, para o sync não o
      // ressuscitar de outra aba.
      if (availableStock <= 0) {
        aviso = "Este produto está esgotado e saiu do seu carrinho.";
        chaveEsgotada = chaveDoItem(item);
        return [];
      }

      const nextQuantity = Math.min(
        quantity,
        availableStock,
        MAX_ITEM_QUANTITY,
      );

      if (quantity > nextQuantity) {
        aviso =
          availableStock <= MAX_ITEM_QUANTITY
            ? `Limite de estoque atingido (${availableStock} ${availableStock === 1 ? "unidade" : "unidades"}).`
            : AVISO_DO_TETO_POR_ITEM;
      }

      chaveAtualizada = chaveDoItem(item);
      return [
        {
          ...item,
          quantity: nextQuantity,
          lastModifiedAt: Date.now(),
        },
      ];
    }
    return [item];
  });

  if (!chaveEsgotada && !chaveAtualizada) {
    return {
      cart: prev,
      aviso: null,
      chaveEsgotada: null,
      chaveAtualizada: null,
    };
  }

  return { cart, aviso, chaveEsgotada, chaveAtualizada };
}

const cartItemSchema = z.object({
  // K2 (caça 4): sem `id` de produto a linha sumia da lista (a tela só desenha
  // linhas com id) mas seguia no total e na contagem -- a cliente pagaria por
  // item que não vê. Linha assim é descartada ao carregar.
  product: z.custom<Product>(
    (v) =>
      typeof v === "object" &&
      v !== null &&
      typeof (v as { id?: unknown }).id === "string" &&
      (v as { id: string }).id.length > 0,
  ),
  quantity: z.number().int().positive().max(MAX_ITEM_QUANTITY),
  variantId: z.string().optional().nullable(),
  // Achado da revisão (17/08/2026): sem esta chave o Zod descarta
  // `variantNames` na hidratação (`safeParse` + `result.data`), e a
  // variação escolhida some do painel de resumo e da nota do pedido em
  // CheckoutView.tsx depois de uma recarga de página.
  variantNames: z.string().optional(),
  // Produto de cadastro antigo com duas escolhas separadas (cor + tamanho):
  // sem esta chave o Zod descartaria a segunda escolha na hidratação e a linha
  // voltaria a se fundir com a da outra combinação (escolhas-do-item.ts).
  outrasVariantIds: z.array(z.string()).optional(),
  lastModifiedAt: z.number().optional(),
});

export interface CartState {
  cart: CartItem[];
  isLoading: boolean;
  /** VERDADE quando a cliente tem conta, o carregamento já destravou (a leitura
   *  do carrinho salvo falhou ou passou de 8 s) e esse carrinho do banco ainda
   *  NÃO foi lido. Aí uma lista vazia não quer dizer "carrinho vazio": a tela
   *  avisa que o carrinho salvo não carregou e oferece `relerCarrinhoSalvo`.
   *  Cai sozinha quando a leitura dá certo. Só leitura: não muda sync nem
   *  gravação (essas seguem presas a `remotoMesclado`). */
  carrinhoSalvoNaoLido: boolean;
  cartTotal: number;
  cartCount: number;
  shippingFee: number;
  /** VERDADE quando o frete exibido é chute, não preço: provedor de cotação
   *  real (Melhor Envio/Frenet) sem cotação escolhida. A tela mostra "a
   *  calcular" em vez de pregarrar `config.shippingFee` no total (laudo
   *  caça-bugs 30/08, achado 7). */
  freteIndefinido: boolean;
  /** FRETE V2 (onda D-1, 03/09): o VEREDITO ÚNICO de "este carrinho sai
   *  grátis?" — o mesmo memo que zera `shippingFee`, agora exposto para a UI
   *  consumir SEM recopiar a regra (lição #53: regra de negócio escrita em
   *  dois lugares diverge; a cópia antiga no ShippingCalculator mostrava
   *  preço cheio ao convidado no limite enquanto o total saia grátis).
   *  Mudança ADITIVA: nenhum consumidor atual quebra.
   *  FRETE V3 (T3, 23/09): passou a ser o veredito da OPÇÃO ESCOLHIDA
   *  (`precoFinalDaOpcao` == 0), nunca mais um booleano global que a regra
   *  local aplicava a qualquer modalidade. */
  freteGratis: boolean;
  /** FRETE V3 (T3, 23/09): quanto a opção escolhida economizou do preço
   *  cheio — a taxa local que deixou de ser cobrada, ou o desconto nacional
   *  (`precoCheio − price`). Zero sem opção escolhida ou sem desconto. */
  descontoDoFrete: number;
  selectedShippingOption: ShippingOption | null;
  /** A opção de frete marcada foi um TOQUE da cliente (`true`) ou a regra
   *  da casa — a mais barata — que escolheu sozinha (`false`)? Só a escolha
   *  da cliente sobrevive a uma cotação nova (captura do dono, 23/09/2026:
   *  o PAC automático sobrevivia à Loggi mais barata). */
  freteEscolhidoPelaCliente: boolean;
  /** CEP para o qual a cotação de frete escolhida foi calculada. O banco precisa
   *  dele para localizar a cotação gravada e confirmar o valor do frete. */
  shippingCep: string | null;
  /** Id do endereço de entrega ESCOLHIDO (o auto-select do principal do
   *  checkout escreve nele também). Fonte compartilhada entre checkout e
   *  carrinho: é por ele que a calculadora aponta para o CEP do endereço
   *  que vai receber. Troca de conta/saída zera. */
  enderecoSelecionadoId: string | null;
  /** O endereço marcado veio de um toque explícito da cliente (`true`) ou
   *  foi o checkout assumindo o principal sozinho (`false`)? Só a escolha
   *  da cliente sobrevive quando o endereço principal da conta muda. */
  enderecoEscolhidoPelaCliente: boolean;
}

export interface CartActions {
  /** Devolve QUANTAS unidades entraram de fato (0 = nada entrou: estoque já
   *  todo no carrinho ou esgotado). Quem celebra a adição ("Salvo!", voo da
   *  bolinha, vibração, aviso falado) olha esse número -- celebrar sem ele
   *  era mentir quando a recusa vinha do estoque. */
  addToCart: (
    product: Product,
    quantity?: number,
    variantId?: string,
    variantNames?: string,
  ) => number;
  /** `variantId` aqui (e em `addToCart`/`updateQuantity`) é a CHAVE da linha:
   *  o id da variação, ou `idA~idB` no produto de duas escolhas separadas
   *  (`chaveDaVariacao`). Com uma escolha só é o id de sempre. */
  removeFromCart: (
    productId: string,
    variantId?: string,
    /** `silencioso`: tirada por conclusão de compra, sem o aviso "Produto
     *  removido do carrinho" por cima da tela de sucesso.
     *  `comDesfazer`: tirada pela lixeira do carrinho -- o aviso ganha a
     *  ação "Desfazer", que devolve a linha como estava (uma vez só, por
     *  alguns segundos). Os demais fluxos não passam e seguem como antes. */
    opcoes?: { silencioso?: boolean; comDesfazer?: boolean },
  ) => void;
  updateQuantity: (
    productId: string,
    quantity: number,
    variantId?: string,
  ) => void;
  /** Sem opção: a PESSOA esvaziou o carrinho e vê o aviso "Carrinho limpo".
   *  `silencioso`: limpeza por conclusão de compra, sem aviso por cima da
   *  tela de sucesso. */
  clearCart: (opcoes?: { silencioso?: boolean }) => void;
  /** Visitante: remove só as linhas compradas do carrinho salvo, e devolve as removidas. */
  concluirCompra: (
    itensEnviados: readonly CartItem[],
    incluirQuantidadeReduzida?: boolean,
  ) => CartItem[];
  getCartTotal: () => number;
  getCartCount: () => number;
  /** `origem` padrão `automatica`: só o toque da cliente passa `cliente`. */
  setSelectedShippingOption: (
    option: ShippingOption | null,
    origem?: OrigemDaEscolhaDoFrete,
  ) => void;
  setShippingCep: (cep: string | null) => void;
  /** `origem` padrão `automatica`: só a escolha explícita da cliente passa `cliente`. */
  setEnderecoSelecionadoId: (
    id: string | null,
    origem?: OrigemDaEscolhaDoEndereco,
  ) => void;
  /** Relê AGORA preço, estoque e situação de cada item no catálogo e deixa o
   *  carrinho como a loja está hoje (o que mudou sai em aviso). Serve a
   *  recusa "Os valores do pedido mudaram. Atualize o carrinho": o app só
   *  relia ao abrir ou por aviso em tempo real. A promessa termina quando a
   *  leitura terminou e NUNCA rejeita — leitura que falha deixa o carrinho
   *  como estava. */
  renovarCarrinhoPeloCatalogo: () => Promise<void>;
  /** Relê AGORA o carrinho salvo da conta (o botão "Tentar de novo" de
   *  `carrinhoSalvoNaoLido`). Zera a contagem de falhas, então a espera
   *  crescente recomeça. NUNCA rejeita; sem conta não faz nada. */
  relerCarrinhoSalvo: () => Promise<void>;
}

export interface CartContextType extends CartState, CartActions {}

const CartStateContext = createContext<CartState | undefined>(undefined);
const CartActionsContext = createContext<CartActions | undefined>(undefined);
const CartContext = createContext<CartContextType | undefined>(undefined);

// Reenvio automático após a gravação do carrinho falhar com o navegador online.
const MAX_REENVIOS_APOS_FALHA = 5;
const ESPERA_BASE_REENVIO_MS = 2_000;
const ESPERA_MAX_REENVIO_MS = 30_000;
// Prazo das leituras REST do carrinho (`cart_items` e catálogo/variações):
// acima dos 8 s do safetyTimeout que destrava a tela; estourar entra no
// `catch` de sempre e dispara `agendarReleitura` em vez de prender em
// `remotoMesclado = false`.
const PRAZO_LEITURA_DO_CARRINHO_MS = 15_000;
// Voltar do segundo plano relê o catálogo no máximo a cada 15 s.
const INTERVALO_MIN_RENOVAR_VISIVEL_MS = 15_000;
const CART_STORAGE_KEY = "marketplace_cart_v1";
// A chave antiga não distinguia visitante de conta. Nenhuma marca dela
// pode apagar uma linha da conta, inclusive depois de atualizar o app.
const CART_GUEST_TOMBSTONES_KEY = "marketplace_cart_tombstones_v1";
const CART_ACCOUNT_TOMBSTONES_KEY = "marketplace_cart_account_tombstones_v1";
// As linhas que o banco já confirmou ter (ver `guardarConfirmado`).
const CART_CONFIRMADO_KEY = "marketplace_cart_confirmado_v1";
// Quanto tempo o aviso da lixeira oferece "Desfazer" (o padrão do aviso, ~4 s,
// é curto para quem tocou sem querer).
const DURACAO_DO_DESFAZER_MS = 6_000;

/** Tombstone entry: tracks when a cart item was intentionally deleted locally */
interface CartTombstone {
  key: string; // productId-chave da variação (escolhas-do-item.ts)
  // Hora DESTE aparelho: só se compara com a hora da linha daqui (outra aba) e
  // com o prazo de 7 dias, nunca com a linha que veio do banco. Também serve de
  // identidade da lápide (o "Desfazer" e a confirmação abaixo comparam igualdade).
  deletedAt: number; // epoch ms
  // A remoção já foi GRAVADA no banco (uma gravação que saiu com a lápide e sem
  // a linha teve sucesso). Antes disso a lápide esconde a linha que o banco
  // ainda traz; depois, a linha que o banco trouxer numa leitura que começou já
  // com a lápide confirmada foi posta de novo por outro aparelho e volta. Sem o
  // campo: lápide de uma versão antiga do app, que segue a regra antiga (hora)
  // até a próxima gravação confirmá-la.
  confirmada?: boolean;
}

function chaveDasLapides(uid: string | null): string {
  return uid ? CART_ACCOUNT_TOMBSTONES_KEY : CART_GUEST_TOMBSTONES_KEY;
}

function loadTombstones(uid: string | null): Map<string, CartTombstone> {
  const chave = chaveDasLapides(uid);
  try {
    const raw = localStorage.getItem(chave);
    if (raw) {
      const parsed:
        | CartTombstone[]
        | { uid: string; marcas: CartTombstone[] }
        | null = JSON.parse(raw);
      // Uma aba antiga pode ter trocado de conta sem limpar esta chave.
      // A marca só vale se trouxer o dono desta leitura.
      let marcas: CartTombstone[];
      if (uid) {
        if (
          Array.isArray(parsed) ||
          parsed?.uid !== uid ||
          !Array.isArray(parsed.marcas)
        ) {
          localStorage.removeItem(chave);
          return new Map();
        }
        marcas = parsed.marcas;
      } else {
        if (!Array.isArray(parsed)) return new Map();
        marcas = parsed;
      }

      const map = new Map<string, CartTombstone>();
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000; // 7-day TTL
      marcas.forEach((t) => {
        if (t.deletedAt > cutoff) map.set(t.key, t);
      });
      return map;
    }
  } catch (e) {
    console.error("[CartContext] Failed to parse tombstones:", e);
  }
  return new Map();
}

function saveTombstones(uid: string | null, map: Map<string, CartTombstone>) {
  try {
    const marcas = Array.from(map.values());
    localStorage.setItem(
      chaveDasLapides(uid),
      JSON.stringify(uid ? { uid, marcas } : marcas),
    );
  } catch (e) {
    console.error("[CartContext] Failed to save tombstones:", e);
  }
}

// Pôr a linha de novo (de verdade) vale mais que a lápide dela: a lápide é
// comparada por relógio, e hora de aparelho que voltou atrás a faria esconder
// o que a cliente acabou de pôr.
function esquecerLapide(uid: string | null, key: string) {
  const lapides = loadTombstones(uid);
  if (lapides.delete(key)) saveTombstones(uid, lapides);
}

/**
 * A gravação que saiu com estas lápides teve sucesso: o banco já não tem as
 * linhas delas. Marca como confirmada só a lápide que continua a MESMA (mesma
 * `deletedAt`) e cuja linha não foi na gravação; a que nasceu durante a
 * gravação, ou foi trocada por outra tirada, segue pendente.
 */
function confirmarLapides(
  uid: string,
  noEnvio: ReadonlyMap<string, CartTombstone>,
  chavesEnviadas: ReadonlySet<string>,
) {
  const lapides = loadTombstones(uid);
  let mudou = false;
  for (const [key, enviada] of noEnvio) {
    if (chavesEnviadas.has(key)) continue;
    const agora = lapides.get(key);
    if (!agora || agora.deletedAt !== enviada.deletedAt || agora.confirmada) {
      continue;
    }
    lapides.set(key, { ...agora, confirmada: true });
    mudou = true;
  }
  if (mudou) saveTombstones(uid, lapides);
}

/** Alguma lápide da conta ainda pendente cuja linha não está no carrinho? */
function temLapidePendenteFora(
  uid: string,
  itens: readonly CartItem[],
): boolean {
  const chaves = new Set(itens.map((item) => chaveDoItem(item)));
  for (const lapide of loadTombstones(uid).values()) {
    if (lapide.confirmada === false && !chaves.has(lapide.key)) return true;
  }
  return false;
}

/** Lápide nova. A da conta nasce pendente (a remoção ainda não foi gravada);
 *  a do visitante não vai ao banco e fica no formato de sempre. */
function novaLapide(
  uid: string | null,
  key: string,
  deletedAt: number,
): CartTombstone {
  return uid ? { key, deletedAt, confirmada: false } : { key, deletedAt };
}

/** Esquece a lápide aceita pela junção, se ela ainda for a mesma. */
function esquecerLapideSeIgual(uid: string | null, lapide: CartTombstone) {
  const lapides = loadTombstones(uid);
  if (lapides.get(lapide.key)?.deletedAt !== lapide.deletedAt) return;
  lapides.delete(lapide.key);
  saveTombstones(uid, lapides);
}

/** A sessão de agora é mesmo desta conta? Qualquer falha diz "não". */
async function sessaoConfirmaAConta(uid: string | null): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    return !!uid && data?.session?.user?.id === uid;
  } catch {
    return false;
  }
}

/**
 * O que o banco enxerga do carrinho: cada linha e a sua quantidade (preço,
 * estoque e carimbo de hora não entram). É a régua para saber se ESTE aparelho
 * tem alguma edição que o banco ainda não viu: carrinho de agora com o mesmo
 * retrato do último que o banco confirmou = nada pendente.
 */
function retratoDoCarrinho(itens: readonly CartItem[]): string {
  return entradasDoCarrinho(itens).join("|");
}

/** Uma linha e a sua quantidade: `chave=quantidade`, em ordem. */
function entradaDoItem(item: CartItem): string {
  return `${chaveDoItem(item)}=${item.quantity}`;
}
function entradasDoCarrinho(itens: readonly CartItem[]): string[] {
  return itens.map(entradaDoItem).sort();
}

/**
 * O app FECHADO por completo perde a memória de "o que o banco já confirmou"
 * (`retratoAlinhado`). Sem ela, ao reabrir, uma linha guardada aqui que o banco
 * não tem mais era tratada como "posta sem rede": voltava ao carrinho e ao
 * banco, ainda que outro aparelho a tivesse tirado. Por isso o aparelho guarda,
 * por conta, as linhas (com a quantidade) que o banco confirmou ter. Linha daqui
 * que NÃO está nesta lista (posta sem rede, quantidade mexida e não enviada)
 * nunca é apagada por esta regra. Sem a lista (cópia de uma versão antiga, ou
 * de outra conta) nada muda: vale a junção de sempre.
 */
function guardarConfirmado(uid: string, itens: readonly CartItem[]): void {
  gravarSeguro(
    CART_CONFIRMADO_KEY,
    JSON.stringify({ uid, entradas: entradasDoCarrinho(itens) }),
  );
}

function lerConfirmado(): { uid: string; entradas: string[] } | null {
  const texto = lerSeguro(CART_CONFIRMADO_KEY);
  if (!texto) return null;
  try {
    const lido: unknown = JSON.parse(texto);
    if (typeof lido !== "object" || lido === null) return null;
    const { uid, entradas } = lido as { uid?: unknown; entradas?: unknown };
    if (typeof uid !== "string" || !Array.isArray(entradas)) return null;
    return {
      uid,
      entradas: entradas.filter((e): e is string => typeof e === "string"),
    };
  } catch {
    return null;
  }
}

/** As linhas confirmadas DESTA conta, ou `null` (sem lista, ou de outra conta). */
function confirmadasDaConta(uid: string | null): Set<string> | null {
  const guardado = lerConfirmado();
  return guardado && uid && guardado.uid === uid
    ? new Set(guardado.entradas)
    : null;
}

/**
 * A cliente mexeu numa linha (tirou, pôs de novo, mudou a quantidade): o que o
 * banco confirmou dela já não vale para a linha de agora. Fica só o que o
 * carrinho de agora ainda tem IGUAL ao confirmado.
 */
function podarConfirmado(itens: readonly CartItem[]): void {
  const guardado = lerConfirmado();
  if (!guardado) return;
  const atuais = new Set(entradasDoCarrinho(itens));
  const entradas = guardado.entradas.filter((e) => atuais.has(e));
  if (entradas.length === guardado.entradas.length) return;
  gravarSeguro(CART_CONFIRMADO_KEY, JSON.stringify({ ...guardado, entradas }));
}

// localStorage pode lançar (modo privado, cota cheia, acesso bloqueado):
// o carrinho segue em memória, sem persistir, em vez de derrubar o Provider.
function lerSeguro(chave: string): string | null {
  try {
    return localStorage.getItem(chave);
  } catch (e) {
    console.error("[CartContext] Failed to read localStorage:", e);
    return null;
  }
}

function gravarSeguro(chave: string, valor: string): void {
  try {
    localStorage.setItem(chave, valor);
  } catch (e) {
    // Aparelho cheio: o carrinho do visitante só mora aqui, e as cópias por
    // produto (recomendações, avaliações, perguntas) se refazem com uma ida à
    // rede. Libera as cópias e tenta uma vez mais; sem cópia para liberar, o
    // carrinho segue na memória, como sempre.
    if (liberarCopiasPorProduto() > 0) {
      try {
        localStorage.setItem(chave, valor);
        return;
      } catch (segundoErro) {
        console.error(
          "[CartContext] Failed to write localStorage:",
          segundoErro,
        );
        return;
      }
    }
    console.error("[CartContext] Failed to write localStorage:", e);
  }
}

function removerSeguro(chave: string): void {
  try {
    localStorage.removeItem(chave);
  } catch (e) {
    console.error("[CartContext] Failed to remove from localStorage:", e);
  }
}

/**
 * O carrinho guardado no aparelho, validado linha a linha (Zod): linha estragada
 * cai, as boas ficam. `null` = texto que não é uma lista (estragado).
 */
function carrinhoDoTextoSalvo(texto: string): CartItem[] | null {
  try {
    const parsed = JSON.parse(texto);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .map((item) => {
        const result = cartItemSchema.safeParse(item);
        return result.success ? (result.data as unknown as CartItem) : null;
      })
      .filter((item): item is CartItem => item !== null);
  } catch (e) {
    console.error("[CartContext] ⚠️ Failed to parse LocalStorage cart:", e);
    return null;
  }
}

/**
 * Lê o estado ATUAL de produtos (vitrine pública: só devolve o que está à
 * venda) e variações. `produtos` lança se a leitura do produto falhar; a das
 * variações NÃO lança (o sync sempre continuou sem elas), mas devolve o erro:
 * quem aplica o catálogo ao carrinho tem de desistir nesse caso, porque produto
 * sem variação faria toda linha com variação parecer "sumida".
 */
async function lerProdutosEVariacoes(ids: string[]) {
  const controlador = new AbortController();
  try {
    return await aguardarComPrazo(
      (async () => {
        const { data: prodData, error: prodError } = await supabase
          .from("vw_produtos_public")
          .select("*")
          .in("id", ids);
        if (controlador.signal.aborted) {
          return { produtos: [], variantes: [], variantesFalharam: true };
        }
        if (prodError) throw prodError;

        const { data: varData, error: varError } = await lerEmPaginas(
          (de, ate) =>
            supabase
              .from("product_variants")
              .select("*")
              .in("product_id", ids)
              .order("id")
              .range(de, ate),
          { signal: controlador.signal },
        );
        if (controlador.signal.aborted) {
          return { produtos: [], variantes: [], variantesFalharam: true };
        }
        if (varError) {
          console.error("[CartContext] Error fetching variants:", varError);
        }
        return {
          produtos: (prodData || []) as Array<Record<string, unknown>>,
          variantes: (varData || []) as Array<Record<string, unknown>>,
          variantesFalharam: !!varError,
        };
      })(),
      PRAZO_LEITURA_DO_CARRINHO_MS,
      () => {
        controlador.abort();
        return erroDeConsultaSemResposta();
      },
    );
  } finally {
    controlador.abort();
  }
}

/**
 * O aviso da mudança de preço/estoque fica na tela tempo de ser lido. A frase é
 * o `id` do aviso: duas leituras em voo ao mesmo tempo (a da abertura e a de um
 * evento em tempo real) contam a mesma mudança, e a cliente vê UM aviso.
 */
function avisarDoCarrinho(frases: string[]) {
  for (const frase of frases) {
    toast.warning(frase, { id: frase, duration: 12000 });
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { config } = useStore();
  const { user, loading: authLoading } = useAuth();
  const { isLeader } = useLeaderElection();
  const userId = user?.id;

  useEffect(() => {
    console.log("[CartContext-Trace] Init - Auth User:", userId || "null");
  }, [userId]);

  const [cart, setCart] = useState<CartItem[]>(() => {
    const saved = lerSeguro(CART_STORAGE_KEY);
    return (saved ? carrinhoDoTextoSalvo(saved) : null) ?? [];
  });

  const [isLoading, setIsLoading] = useState(true);

  // Declarados AQUI, antes dos efeitos que os zeram (troca de conta,
  // limpar, mudança de carrinho): o setter do frete é um `useCallback` e
  // entra nas listas de dependências — referenciá-lo antes da declaração
  // seria erro de TDZ no render.
  // A opção, quem a escolheu e o CEP cotado mudam juntos, num estado só —
  // nunca um sem o outro (uma escolha nula nunca é "da cliente", e manter a
  // retirada ao mudar os itens preserva também o CEP para a recotação).
  const [escolhaDoFrete, setEscolhaDoFrete] = React.useState<{
    opcao: ShippingOption | null;
    daCliente: boolean;
    cep: string | null;
  }>({ opcao: null, daCliente: false, cep: null });
  const selectedShippingOption = escolhaDoFrete.opcao;
  const freteEscolhidoPelaCliente = escolhaDoFrete.daCliente;
  const shippingCep = escolhaDoFrete.cep;
  const setSelectedShippingOption = useCallback(
    (
      option: ShippingOption | null,
      origem: OrigemDaEscolhaDoFrete = "automatica",
    ) => {
      setEscolhaDoFrete((atual) => {
        const daCliente = option !== null && origem === "cliente";
        if (atual.opcao === option && atual.daCliente === daCliente) {
          return atual;
        }
        return { ...atual, opcao: option, daCliente };
      });
    },
    [],
  );
  const setShippingCep = useCallback((cep: string | null) => {
    setEscolhaDoFrete((atual) =>
      atual.cep === cep ? atual : { ...atual, cep },
    );
  }, []);
  // Mesmo contrato do frete acima: o id e QUEM o escolheu mudam juntos, num
  // estado só (um id nulo nunca é "da cliente").
  const [escolhaDoEndereco, setEscolhaDoEndereco] = React.useState<{
    id: string | null;
    daCliente: boolean;
  }>({ id: null, daCliente: false });
  const enderecoSelecionadoId = escolhaDoEndereco.id;
  const enderecoEscolhidoPelaCliente = escolhaDoEndereco.daCliente;
  const setEnderecoSelecionadoId = useCallback(
    (id: string | null, origem: OrigemDaEscolhaDoEndereco = "automatica") => {
      setEscolhaDoEndereco({
        id,
        daCliente: id !== null && origem === "cliente",
      });
    },
    [],
  );
  const isInitialLoad = useRef(true);
  const syncLocked = useRef(true); // Guard for initial hydration
  const persistenciaLocalPendenteRef = useRef(false);
  const desmarcarPersistenciaPendenteRef = useRef<(() => void) | null>(null);
  const [destravamentosLocais, setDestravamentosLocais] = useState(0);
  const ultimoDestravamentoLocalRef = useRef(0);

  // Enquanto houver alteração de carrinho só em memória (aguardando destravar
  // o load inicial ou pós-login para gravar em localStorage), veta recarga
  // automática de atualização para o item recém-adicionado não sumir.
  const definirPersistenciaLocalPendente = useCallback((pendente: boolean) => {
    persistenciaLocalPendenteRef.current = pendente;
    if (pendente) {
      if (!desmarcarPersistenciaPendenteRef.current) {
        desmarcarPersistenciaPendenteRef.current = marcarOperacaoSensivel(
          "carrinho-pendente-de-persistencia",
        );
      }
      return;
    }
    const desmarcar = desmarcarPersistenciaPendenteRef.current;
    desmarcarPersistenciaPendenteRef.current = null;
    desmarcar?.();
  }, []);

  useEffect(
    () => () => definirPersistenciaLocalPendente(false),
    [definirPersistenciaLocalPendente],
  );

  // Safety timeout: Only runs if auth is NOT loading but we are still stuck
  useEffect(() => {
    if (authLoading) return;

    if (!userId) {
      setIsLoading(false);
      syncLocked.current = false;
      // IMPORTANT: We do NOT set isInitialLoad.current = false here.
      // We want it to stay true until an actual DB sync attempt for a user happens.
      return;
    }

    const safetyTimeout = setTimeout(() => {
      if (isInitialLoad.current || isLoading) {
        console.warn(
          "[CartContext] ⚠️ Safety timeout (8s) reached. Force unblocking cart loading.",
        );
        setIsLoading(false);
        syncLocked.current = false;
        isInitialLoad.current = false;
        if (persistenciaLocalPendenteRef.current) {
          setDestravamentosLocais((n) => n + 1);
        }
      }
    }, 8000);
    return () => clearTimeout(safetyTimeout);
  }, [isLoading, userId, authLoading]);

  // Persistence to LocalStorage
  const cartPersistidoNaConclusaoRef = useRef<CartItem[] | null>(null);
  const cartUltimoVistoNaPersistenciaRef = useRef<CartItem[]>(cart);
  const cartLimpoRef = useRef<CartItem[] | null>(null);
  useEffect(() => {
    const cartMudou = cart !== cartUltimoVistoNaPersistenciaRef.current;
    cartUltimoVistoNaPersistenciaRef.current = cart;
    if (destravamentosLocais !== ultimoDestravamentoLocalRef.current) {
      ultimoDestravamentoLocalRef.current = destravamentosLocais;
    }

    if (cartMudou) {
      const concluido = cartPersistidoNaConclusaoRef.current;
      cartPersistidoNaConclusaoRef.current = null;
      const limpo = cartLimpoRef.current;
      cartLimpoRef.current = null;
      if (cart === concluido || cart === limpo) {
        definirPersistenciaLocalPendente(false);
        return;
      }
      // Only save to localStorage if we are not in the middle of an initial load
      if (syncLocked.current || isInitialLoad.current) {
        definirPersistenciaLocalPendente(true);
        return;
      }
      gravarSeguro(CART_STORAGE_KEY, JSON.stringify(cart));
      definirPersistenciaLocalPendente(false);
      return;
    }

    if (
      persistenciaLocalPendenteRef.current &&
      !syncLocked.current &&
      !isInitialLoad.current
    ) {
      gravarSeguro(CART_STORAGE_KEY, JSON.stringify(cart));
      definirPersistenciaLocalPendente(false);
    }
  }, [cart, isLoading, destravamentosLocais, definirPersistenciaLocalPendente]);

  // O que o banco confirmou de uma linha deixa de valer quando a cliente mexe
  // nela (ver `guardarConfirmado`).
  useEffect(() => {
    podarConfirmado(cart);
  }, [cart]);

  // Track which user we have already synced for
  const lastSessionUserId = useRef<string | null>(null);

  // Conta atual, para a leitura em voo saber se ainda é a dela quando voltar.
  const userIdAtualRef = useRef<string | null>(userId ?? null);
  useEffect(() => {
    userIdAtualRef.current = userId ?? null;
  }, [userId]);

  const authLoadingRef = useRef(authLoading);
  useEffect(() => {
    authLoadingRef.current = authLoading;
  }, [authLoading]);

  // O carrinho que a cliente está VENDO agora, para a releitura do catálogo
  // comparar o "antes" sem entrar num updater do estado.
  const cartRef = useRef(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  // Visitante com o app em duas abas: cada aba grava o carrinho INTEIRO dela, e
  // a que mexe por último apagava o que a outra pôs. O navegador avisa (evento
  // "storage") só as OUTRAS abas quando o valor muda; aqui a aba adota o que a
  // outra gravou — o último a gravar vence, sem fusão. Com conta o banco é a
  // fonte, e com pedido sem resposta o carrinho não muda por baixo.
  useEffect(() => {
    const aoGravarEmOutraAba = (e: StorageEvent) => {
      if (e.key !== null && e.key !== CART_STORAGE_KEY) return;
      if (e.storageArea && e.storageArea !== localStorage) return;
      if (userIdAtualRef.current) return;
      if (isInitialLoad.current || syncLocked.current) return;
      if (haChaveDoPedidoVigente(null)) return;
      // O evento pode ser anterior à última edição daqui: ele só avisa.
      // Quem manda é o carrinho que continua salvo agora, não o retrato dele.
      let novo: CartItem[] | null;
      try {
        const atual = localStorage.getItem(CART_STORAGE_KEY);
        novo = atual === null ? [] : carrinhoDoTextoSalvo(atual);
      } catch {
        // Falha de leitura não significa carrinho vazio: preserva a memória.
        return;
      }
      if (!novo) return;
      if (JSON.stringify(novo) === JSON.stringify(cartRef.current)) return;
      setCart(novo);
    };
    window.addEventListener("storage", aoGravarEmOutraAba);
    return () => window.removeEventListener("storage", aoGravarEmOutraAba);
  }, []);

  // O carrinho que está no BANCO só é conhecido depois que a leitura inicial
  // teve sucesso e foi mesclada ao daqui. Até lá NADA vai ao servidor: a RPC
  // `sync_cart_atomic` apaga o carrinho salvo antes de gravar, então mandar só
  // o que há neste aparelho (ex.: o carrinho de convidado) apagaria o que a
  // cliente já tinha na conta. O destravamento da tela (`syncLocked`,
  // `isInitialLoad`, `isLoading`) é outra coisa: o carrinho local funciona
  // mesmo com a leitura falhando.
  // O estado `remotoMesclado` só vira verdadeiro no MESMO render que aplica a
  // junção; o ref (lido por quem grava) acompanha no efeito DEPOIS desse render,
  // quando o temporizador de gravação velho (com o carrinho sem a junção) já foi
  // cancelado — antes disso a trava segue fechada.
  const [remotoMesclado, setRemotoMesclado] = useState(false);
  const remotoMescladoRef = useRef(false);
  useEffect(() => {
    remotoMescladoRef.current = remotoMesclado;
  }, [remotoMesclado]);
  // A conta cuja leitura inicial já foi aberta (o efeito de troca de conta, mais
  // abaixo, grava junto com o `isLoading(true)`). Só alimenta
  // `carrinhoSalvoNaoLido`: no render em que a conta muda, `isLoading` e
  // `remotoMesclado` ainda são os da conta de antes, e sem esta conferência o
  // aviso piscaria um quadro a cada entrada na conta.
  const [contaAberta, setContaAberta] = useState<string | null>(null);

  // Gravação do carrinho no banco: uma por vez (`syncPending`), com dono
  // único por envio (`gravacaoEmVooRef`) e retrato do último carrinho enviado
  // (`lastSyncedCart`, o JSON inteiro).
  const syncPending = useRef(false);
  const gravacaoEmVooRef = useRef<symbol | null>(null);
  const lastSyncedCart = useRef<string>("");
  // Retrato (ver `retratoDoCarrinho`) do último carrinho que o BANCO confirmou
  // ter igual ao daqui: o que este aparelho enviou com sucesso, ou o que leu e
  // mesclou sem sobrar nada só daqui. `null` = desconhecido. Carrinho de agora
  // com este mesmo retrato = nenhuma edição pendente: se uma releitura ao vivo
  // não traz uma linha, outro aparelho a tirou (o banco manda). Diferente (ou
  // `null`) = a cliente mexeu e o banco ainda não viu: a junção de sempre.
  const retratoAlinhado = useRef<string | null>(null);
  // As mesmas linhas de `retratoAlinhado`, uma a uma (`entradaDoItem`): linha
  // daqui que está nelas não foi mexida desde a última conversa com o banco, e
  // na junção vale a do banco; linha que não está foi mexida aqui e vale a
  // daqui. É isto que decide, nunca a hora de um aparelho.
  const entradasAlinhadas = useRef<Set<string> | null>(null);
  // O que a última leitura trouxe de cada linha do banco (quantidade e o
  // `updated_at` que o PRÓPRIO banco deu). A gravação devolve esse carimbo
  // para a linha que segue com a mesma quantidade; a linha mudada vai sem
  // carimbo e o banco põe a hora dele. Hora de aparelho não vai ao banco.
  const linhasLidasDoBanco = useRef(
    new Map<string, { quantity: number; updatedAt: string | null }>(),
  );
  // Sobe quando uma gravação começa e quando termina: a releitura que atravessou
  // uma gravação tem um retrato do banco de ANTES dela e não vale para tirar
  // nada daqui.
  const geracaoDaGravacao = useRef(0);

  // Leitura inicial que falhou: relê com espera crescente e teto (mesmos
  // limites do reenvio da gravação), e ainda ao voltar online, ao ficar
  // visível e na próxima edição da cliente (ver os efeitos mais abaixo).
  const falhasDeLeitura = useRef(0);
  const timerDaReleitura = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncFromDBRef = useRef<(force?: boolean) => Promise<void>>(
    async () => {},
  );
  const cancelarReleitura = useCallback(() => {
    if (timerDaReleitura.current === null) return;
    clearTimeout(timerDaReleitura.current);
    timerDaReleitura.current = null;
  }, []);
  const agendarReleitura = useCallback(() => {
    falhasDeLeitura.current += 1;
    if (falhasDeLeitura.current > MAX_REENVIOS_APOS_FALHA) return;
    // Sem rede quem retoma é o evento `online`.
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    cancelarReleitura();
    const espera = Math.min(
      ESPERA_BASE_REENVIO_MS * 2 ** (falhasDeLeitura.current - 1),
      ESPERA_MAX_REENVIO_MS,
    );
    timerDaReleitura.current = setTimeout(() => {
      timerDaReleitura.current = null;
      void syncFromDBRef.current(true);
    }, espera);
  }, [cancelarReleitura]);

  // CONVIDADO (sem conta não há `syncFromDB` para reler o catálogo): ao abrir o
  // app, relê preço, estoque e situação de cada item e deixa o carrinho como o
  // catálogo está HOJE. Falhou a leitura -> o carrinho fica como estava (nunca
  // pior que antes). Carrinho vazio -> nenhuma leitura.
  // Também é a ação `renovarCarrinhoPeloCatalogo` (com ou sem conta): a recusa
  // "Os valores do pedido mudaram. Atualize o carrinho" a chama antes de levar
  // a cliente ao carrinho. Só mexe no carrinho local — o sync com o banco segue
  // o caminho normal (a mudança de `cart` o dispara).
  // `respeitarPedidoPendente` (chamadores automáticos: abertura sem conta e volta
  // do segundo plano): se a chave do pedido nasceu enquanto a leitura estava em
  // voo, o resultado é descartado — o catálogo já vê o estoque que o PRÓPRIO
  // pedido consumiu. A ação explícita da recusa não passa a opção e aplica sempre.
  // Duas leituras podem se sobrepor (abertura + volta ao app). Só a MAIS NOVA
  // vale: a antiga trazia estoque e preço de antes da reposição e, ao terminar
  // depois, cortava a quantidade que a cliente já tinha escolhido.
  const geracaoDoCatalogoRef = useRef(0);
  const renovarPeloCatalogo = useCallback(
    async (opcoes?: { respeitarPedidoPendente?: boolean }) => {
      const uidDaLeitura = userIdAtualRef.current;
      const ids = Array.from(new Set(cartRef.current.map((i) => i.product.id)));
      if (ids.length === 0) return;
      const geracao = ++geracaoDoCatalogoRef.current;
      const superada = () => geracao !== geracaoDoCatalogoRef.current;
      // Só a ação da cliente ("Atualizar o carrinho") avisa que não deu: seguir
      // sem travar é a regra, mas calar fazia ela cair de novo na mesma recusa.
      // A frase é o `id`: falhas seguidas mostram UM aviso.
      const avisarQueNaoDeu = () => {
        if (opcoes?.respeitarPedidoPendente === true) return;
        const frase =
          "Não deu para conferir preços e estoque agora. Vamos conferir de novo no pagamento.";
        toast.info(frase, { id: frase });
      };
      try {
        const lido = await lerProdutosEVariacoes(ids);
        if (superada()) return;
        if (lido.variantesFalharam) return avisarQueNaoDeu();
        const catalogo = montarCatalogo(ids, lido.produtos, lido.variantes);
        const avisos = await avisosDoCarrinho(cartRef.current, catalogo);
        // Uma leitura mais nova começou enquanto esta esperava: o resultado
        // desta já é velho e não pode cortar quantidade nem avisar.
        if (superada()) return;
        // A conta mudou durante a leitura: o carrinho de agora não é o que foi
        // perguntado.
        if (userIdAtualRef.current !== uidDaLeitura) return;
        if (
          opcoes?.respeitarPedidoPendente === true &&
          haChaveDoPedidoVigente(uidDaLeitura)
        ) {
          return;
        }
        setCart((prev) => aplicarCatalogoAoCarrinho(prev, catalogo));
        avisarDoCarrinho(avisos);
      } catch (err) {
        console.error("[CartContext] ❌ Catalog refresh failed:", err);
        if (!superada()) avisarQueNaoDeu();
      }
    },
    [],
  );

  // Zera a memória quando o boot limpa o aparelho sem troca de conta.
  useEffect(() => {
    const aoApagar = () => {
      if (userIdAtualRef.current) return;
      const vazio: CartItem[] = [];
      cartRef.current = vazio;
      cartLimpoRef.current = vazio;
      geracaoDoCatalogoRef.current += 1;
      setCart(vazio);
      definirPersistenciaLocalPendente(false);
    };
    window.addEventListener("ikcous:dados-da-conta-apagados", aoApagar);
    return () => {
      window.removeEventListener("ikcous:dados-da-conta-apagados", aoApagar);
    };
  }, [definirPersistenciaLocalPendente]);

  // Duas leituras da MESMA conta podem se sobrepor (aviso ao vivo + rede que
  // volta). Só a MAIS NOVA vale: a antiga trazia o retrato do banco e o estoque
  // de antes e, ao terminar depois, cortava a quantidade e devolvia a linha que
  // outro aparelho tirou. Mesmo padrão de `geracaoDoCatalogoRef`.
  const geracaoDaLeituraDaConta = useRef(0);
  const syncFromDB = useCallback(
    async (force = false) => {
      if (authLoading) {
        console.log(
          "[CartContext] ⏳ Auth is still loading. Skipping syncFromDB.",
        );
        return;
      }

      if (!userId) {
        console.log("[CartContext] ℹ️ No user detected. Preserving local cart.");
        setIsLoading(false);
        syncLocked.current = false;
        isInitialLoad.current = false;
        if (persistenciaLocalPendenteRef.current) {
          setDestravamentosLocais((n) => n + 1);
        }
        // Abrir o app com pedido enviado e sem confirmação: o carrinho não muda
        // por baixo (ver `haChaveDoPedidoVigente`, lote 249).
        if (!haChaveDoPedidoVigente(null)) {
          void renovarPeloCatalogo({ respeitarPedidoPendente: true });
        }
        return;
      }

      if (!isInitialLoad.current && !force) return;

      const uidDaLeitura = userId;
      const geracaoDaLeitura = ++geracaoDaLeituraDaConta.current;
      const superada = () =>
        geracaoDaLeitura !== geracaoDaLeituraDaConta.current;
      // Como estava a conversa com o banco quando ESTA leitura começou: só vale
      // "o banco manda" para a releitura que começou depois da primeira junção
      // e sem gravação em voo (ver `bancoManda` abaixo).
      const leituraDepoisDaJuncao = remotoMescladoRef.current;
      const gravandoNoInicio = syncPending.current;
      const geracaoNaLeitura = geracaoDaGravacao.current;
      // O que o banco tinha confirmado quando ESTA leitura saiu. Tem de ser o
      // de agora, não o da hora da junção: uma leitura que saiu antes de uma
      // gravação e voltou depois traz o banco de antes, e a linha que essa
      // gravação levou ainda conta como mexida aqui (não volta para a antiga).
      const confirmadasNoInicio =
        entradasAlinhadas.current ?? confirmadasDaConta(uidDaLeitura);
      const lapidesConfirmadasNoInicio = new Map<string, number>();
      for (const lapide of loadTombstones(uidDaLeitura).values()) {
        if (lapide.confirmada === true) {
          lapidesConfirmadasNoInicio.set(lapide.key, lapide.deletedAt);
        }
      }
      try {
        const startTime = Date.now();
        console.log(
          "[CartContext] 🔄 Sync from Supabase started (force: %s)...",
          force,
        );
        const { data: dbItems, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.from("cart_items").select("*").eq("user_id", userId),
          ),
          PRAZO_LEITURA_DO_CARRINHO_MS,
          () => erroDeConsultaSemResposta(),
        );

        if (error) throw error;
        if (userIdAtualRef.current !== (uidDaLeitura ?? null) || superada()) {
          return;
        }
        // Lista vazia sem a sessão da dona (token vencido + login fora do ar:
        // a consulta sai com a chave pública e a RLS devolve `[]` sem erro):
        // falha como qualquer erro de leitura, mantendo a gravação travada e
        // o aviso de carrinho salvo não lido até a sessão voltar.
        if (dbItems && dbItems.length === 0) {
          await confirmarListaVaziaDaConta(uidDaLeitura);
          if (userIdAtualRef.current !== (uidDaLeitura ?? null) || superada()) {
            return;
          }
        }
        const endTime = Date.now();
        console.log(
          "[CartContext] ✅ Cart items fetch completed in %dms. Items:",
          endTime - startTime,
          dbItems?.length || 0,
        );

        if (dbItems) {
          // Os itens do banco E os que a cliente já tem aqui: uma leitura só
          // do catálogo serve para montar o carrinho do banco e para renovar
          // o carrinho local (o preço do dia em que o item entrou não vale
          // mais). Mesma consulta de antes, com mais ids.
          const productIds = Array.from(
            new Set([
              ...dbItems.map((item) => item.product_id),
              ...cartRef.current.map((item) => item.product.id),
            ]),
          ).filter((id): id is string => id !== null);

          let products: any[] = [];
          let variants: any[] = [];
          let catalogo: CatalogoLido | null = null;

          if (productIds.length > 0) {
            const lido = await lerProdutosEVariacoes(productIds);
            if (
              userIdAtualRef.current !== (uidDaLeitura ?? null) ||
              superada()
            ) {
              return;
            }
            products = lido.produtos;
            variants = lido.variantes;
            // Sem as variações não há preço confiável para reconstruir o
            // carrinho remoto. Mantém a cópia local e tenta reler, sem gravar
            // um carrinho incompleto por cima do banco.
            if (lido.variantesFalharam) {
              const faltaPrecoDaVariacao = dbItems.some((item) => {
                // A coluna guarda a chave da linha; o preço é do primeiro id.
                const { variantId } = separarChave(item.variant_id);
                return (
                  variantId &&
                  !cartRef.current.some(
                    (local) =>
                      local.product.id === item.product_id &&
                      local.product.variants?.some((v) => v.id === variantId),
                  )
                );
              });
              if (faltaPrecoDaVariacao) {
                toast.error(
                  "Não foi possível conferir o preço das variações. Tente novamente.",
                  { id: "carrinho-variantes-indisponiveis" },
                );
              }
              throw new Error("Catálogo de variações indisponível");
            }
            catalogo = montarCatalogo(productIds, products, variants);
          }

          const reconstructedCart: CartItem[] = dbItems
            .map((dbItem) => {
              const rawProduct = products.find(
                (p) => p.id === dbItem.product_id,
              );
              if (!rawProduct) return null;

              const productWithVariants = {
                ...rawProduct,
                product_variants: variants.filter(
                  (v) => v.product_id === rawProduct.id,
                ),
              };

              // `lastModifiedAt` é a hora de uma edição feita NESTE aparelho; a
              // linha que veio do banco não tem nenhuma (o `updated_at` dela é
              // de outro relógio e não se compara com o daqui).
              const item: CartItem = {
                product: mapProductFromDB(productWithVariants),
                quantity: dbItem.quantity,
                lastModifiedAt: 0,
              };
              // A coluna guarda a chave da linha (`idA~idB` no produto de duas
              // escolhas separadas); linha antiga tem só o id e abre igual.
              const { variantId, outrasVariantIds } = separarChave(
                dbItem.variant_id,
              );
              if (variantId) item.variantId = variantId;
              if (outrasVariantIds.length > 0)
                item.outrasVariantIds = outrasVariantIds;
              if ((dbItem as any).variant_names)
                item.variantNames = (dbItem as any).variant_names;
              return item;
            })
            .filter((item): item is CartItem => item !== null);

          // O que a cliente VIA antes desta leitura (o carrinho daqui mais o
          // que só existia no do banco): a base do aviso "o preço mudou".
          let avisos: string[] = [];
          if (catalogo) {
            try {
              const chavesDeAqui = new Set(
                cartRef.current.map((item) => chaveDoItem(item)),
              );
              avisos = await avisosDoCarrinho(
                [
                  ...cartRef.current,
                  ...reconstructedCart.filter(
                    (item) => !chavesDeAqui.has(chaveDoItem(item)),
                  ),
                ],
                catalogo,
              );
            } catch (err) {
              console.error("[CartContext] Failed to build cart notices:", err);
            }

            // Item guardado na conta cujo produto foi pausado ou excluído: o
            // banco só tem o id (sem nome), então não há produto para o aviso
            // acima nomear — e sem esta frase ele sumia do carrinho calado.
            // Fica de fora o que o aviso acima já cobre: a mesma linha também
            // está neste aparelho (e lá o aviso tem o nome).
            const chavesDeAqui = new Set(
              cartRef.current.map((item) => chaveDoItem(item)),
            );
            const saiuSemNome = dbItems.filter(
              (dbItem) =>
                !products.some((p) => p.id === dbItem.product_id) &&
                !chavesDeAqui.has(
                  `${dbItem.product_id}-${normalizarChave(dbItem.variant_id)}`,
                ),
            ).length;
            if (saiuSemNome === 1) {
              avisos.push(
                "Um item do seu carrinho guardado está indisponível e não aparece mais nele.",
              );
            } else if (saiuSemNome > 1) {
              avisos.push(
                `${saiuSemNome} itens do seu carrinho guardado estão indisponíveis e não aparecem mais nele.`,
              );
            }
          }

          // A conta saiu/trocou durante a leitura: o carrinho dela não é de
          // quem está agora (o efeito de troca já limpou o estado).
          if (userIdAtualRef.current !== (uidDaLeitura ?? null)) return;
          // Uma leitura mais nova começou enquanto esta esperava: o retrato e o
          // catálogo daqui já são velhos e não valem para mexer no carrinho.
          if (superada()) return;

          // Pedido enviado e ainda sem confirmação (ao abrir o app de novo, ou
          // numa releitura qualquer): o catálogo vê o estoque que o PRÓPRIO
          // pedido consumiu. Aplicá-lo mudaria o carrinho, a chave do pedido
          // giraria e o novo "Finalizar" criaria um SEGUNDO pedido. A junção
          // com o carrinho do servidor segue; o catálogo (e o aviso sobre ele)
          // esperam a confirmação ou os 30 min da chave.
          const catalogoEmEspera = haChaveDoPedidoVigente(uidDaLeitura ?? null);
          if (catalogoEmEspera) avisos = [];

          // Na junção fica o produto NOVO (preço, estoque, situação) com a
          // quantidade que a junção escolheu (a daqui se foi mexida aqui, a do
          // banco se não). Antes ficava a cópia local velha do produto.
          const comOCatalogo = (itens: CartItem[]) =>
            catalogo && !catalogoEmEspera
              ? aplicarCatalogoAoCarrinho(itens, catalogo)
              : itens;

          // Nenhuma gravação estava em voo, começou ou terminou desde que esta
          // leitura saiu: o retrato do banco que ela trouxe ainda é o de agora.
          const semGravacaoNoMeio = () =>
            !gravandoNoInicio &&
            !syncPending.current &&
            geracaoDaGravacao.current === geracaoNaLeitura;
          // As linhas que o banco tem (inclusive as de produto que o catálogo
          // não devolveu: essas ficam como sempre ficaram).
          const linhasNoBanco = new Set(
            dbItems.map(
              (dbItem) =>
                `${dbItem.product_id}-${normalizarChave(dbItem.variant_id)}`,
            ),
          );
          const retratoDoBanco = retratoDoCarrinho(reconstructedCart);
          // O `updated_at` de cada linha, só para a lápide de versão antiga
          // (sem `confirmada`), que segue a regra antiga até ser confirmada.
          const horaDaLinhaNoBanco = new Map(
            dbItems.map((dbItem) => [
              `${dbItem.product_id}-${normalizarChave(dbItem.variant_id)}`,
              dbItem.updated_at ? Date.parse(dbItem.updated_at) || 0 : 0,
            ]),
          );

          // O BANCO MANDA: releitura ao vivo (depois da primeira junção), sem
          // gravação no meio, sem pedido sem resposta (a chave do pedido nasce
          // do carrinho e não pode girar), e com a conta confirmada pela
          // sessão -- uma leitura vazia de quem perdeu a sessão não é "o
          // outro aparelho esvaziou". Só aqui as linhas que o banco não tem
          // saem do carrinho daqui; se há edição pendente (o retrato de agora
          // difere do último confirmado, conferido dentro do estado abaixo),
          // vale a junção de sempre.
          let bancoManda =
            leituraDepoisDaJuncao &&
            !catalogoEmEspera &&
            retratoAlinhado.current !== null &&
            semGravacaoNoMeio();
          if (
            bancoManda &&
            cartRef.current.some(
              (item) => !linhasNoBanco.has(chaveDoItem(item)),
            )
          ) {
            bancoManda = await sessaoConfirmaAConta(uidDaLeitura);
            if (userIdAtualRef.current !== (uidDaLeitura ?? null)) return;
            if (superada()) return;
            bancoManda = bancoManda && semGravacaoNoMeio();
          }

          // APP REABERTO (ainda sem o retrato em memória; com ele vale o
          // `bancoManda` acima, que não muda): as linhas que o banco confirmou
          // ter e que ele não tem mais foram tiradas em outro aparelho. Só
          // entram aqui as que o aparelho guardou como confirmadas (ver
          // `guardarConfirmado`); mesmas travas do `bancoManda`.
          const confirmadas =
            retratoAlinhado.current === null
              ? confirmadasDaConta(uidDaLeitura ?? null)
              : null;
          const tiradaFora = (item: CartItem) =>
            !!confirmadas &&
            confirmadas.has(entradaDoItem(item)) &&
            !linhasNoBanco.has(chaveDoItem(item));
          let confirmadasSaem =
            !!confirmadas &&
            !catalogoEmEspera &&
            semGravacaoNoMeio() &&
            cartRef.current.some(tiradaFora);
          if (confirmadasSaem) {
            confirmadasSaem = await sessaoConfirmaAConta(uidDaLeitura);
            if (userIdAtualRef.current !== (uidDaLeitura ?? null)) return;
            if (superada()) return;
            confirmadasSaem = confirmadasSaem && semGravacaoNoMeio();
          }

          linhasLidasDoBanco.current = new Map(
            dbItems.map((dbItem) => [
              `${dbItem.product_id}-${normalizarChave(dbItem.variant_id)}`,
              {
                quantity: dbItem.quantity,
                updatedAt: dbItem.updated_at ?? null,
              },
            ]),
          );

          setCart((prev) => {
            const tombstones = loadTombstones(uidDaLeitura);
            // Nada pendente aqui: o carrinho de agora é o último que o banco
            // confirmou ter igual ao daqui (na memória, ou nas linhas que o
            // aparelho guardou como confirmadas).
            const nadaPendente =
              (retratoAlinhado.current !== null &&
                retratoDoCarrinho(prev) === retratoAlinhado.current) ||
              (confirmadasSaem &&
                prev.every((item) => confirmadas?.has(entradaDoItem(item))));
            const bancoMandaAgora = bancoManda && nadaPendente;
            // O carrinho que sai desta junção igual ao que o banco tem fica
            // registrado como "confirmado pelo banco" (a próxima releitura sabe
            // que nada daqui está pendente). Com nada pendente, o efeito de
            // gravação também não reenvia: o banco já tem exatamente essas
            // linhas e quantidades (tirou ou acrescentou, tanto faz), e reenviar
            // uma visão de segundos atrás apagaria o que o outro aparelho
            // gravar nesse meio tempo. Se o catálogo ajustou a quantidade, o
            // retrato difere e a gravação segue como sempre; aparelho que não
            // estava alinhado também segue como sempre.
            const fechar = (resultado: CartItem[]) => {
              if (
                semGravacaoNoMeio() &&
                retratoDoCarrinho(resultado) === retratoDoBanco
              ) {
                retratoAlinhado.current = retratoDoBanco;
                entradasAlinhadas.current = new Set(
                  entradasDoCarrinho(resultado),
                );
                if (uidDaLeitura) guardarConfirmado(uidDaLeitura, resultado);
                if (nadaPendente) {
                  lastSyncedCart.current = JSON.stringify(resultado);
                }
              }
              return resultado;
            };
            const prevHash = JSON.stringify(prev);
            const reconHash = JSON.stringify(reconstructedCart);
            if (prevHash === reconHash && tombstones.size === 0) {
              // Skip updating state if the lists match exactly to prevent cycles
              return fechar(comOCatalogo(prev));
            }

            // If local cart is empty AND no tombstones exist, adopt remote
            if (prev.length === 0 && tombstones.size === 0) {
              console.log(
                "[CartContext] ✅ Remote cart adopted (local was empty, no tombstones).",
              );
              return fechar(
                comOCatalogo(
                  reconstructedCart.map((item) => ({
                    ...item,
                    lastModifiedAt: item.lastModifiedAt || Date.now(),
                  })),
                ),
              );
            }

            const mergedMap = new Map<string, CartItem>();

            // As linhas daqui primeiro (a hora delas é a DESTE aparelho e só se
            // compara com a lápide, também deste aparelho).
            prev.forEach((item) => {
              const key = chaveDoItem(item);
              // A exclusão de outra aba também vale para a cópia que ficou aqui.
              const tombstone = tombstones.get(key);
              if (
                tombstone &&
                tombstone.deletedAt > (item.lastModifiedAt || 0)
              ) {
                return;
              }
              // Outro aparelho tirou esta linha e nada daqui está pendente.
              if (bancoMandaAgora && !linhasNoBanco.has(key)) return;
              if (confirmadasSaem && tiradaFora(item)) return;
              mergedMap.set(key, {
                ...item,
                lastModifiedAt: item.lastModifiedAt || 0,
              });
            });

            // As linhas do banco. Nenhuma hora de aparelho decide aqui: os dois
            // relógios (o daqui e o de quem gravou) não se comparam.
            reconstructedCart.forEach((remoteItem) => {
              const key = chaveDoItem(remoteItem);

              const tombstone = tombstones.get(key);
              if (tombstone) {
                // Lápide pendente (a remoção ainda não foi gravada): a linha
                // que o banco traz é a que a próxima gravação tira. Lápide já
                // confirmada quando esta leitura saiu: o banco ficou sem a
                // linha e alguém a pôs de novo -- ela volta e a lápide sai.
                const postaDeNovo =
                  tombstone.confirmada === undefined
                    ? (horaDaLinhaNoBanco.get(key) ?? 0) >= tombstone.deletedAt
                    : lapidesConfirmadasNoInicio.get(key) ===
                      tombstone.deletedAt;
                if (!postaDeNovo) return;
                esquecerLapideSeIgual(uidDaLeitura, tombstone);
              }

              const local = mergedMap.get(key);
              if (!local) {
                mergedMap.set(key, remoteItem);
                return;
              }
              // Linha mexida aqui desde a última conversa com o banco (ou sem
              // saber o que o banco tinha): vale a daqui, que a próxima
              // gravação leva. Linha que este aparelho não mexeu: vale a do
              // banco (outro aparelho a mudou).
              const mexidaAqui =
                !confirmadasNoInicio ||
                !confirmadasNoInicio.has(entradaDoItem(local));
              if (!mexidaAqui && local.quantity !== remoteItem.quantity) {
                mergedMap.set(key, remoteItem);
              }
            });

            const mergedArray = Array.from(mergedMap.values());
            return fechar(comOCatalogo(mergedArray));
          });
          // Carrinho do banco lido e mesclado: agora a gravação sabe o que
          // vai substituir. No mesmo lote da junção (ver `remotoMesclado`).
          falhasDeLeitura.current = 0;
          cancelarReleitura();
          setRemotoMesclado(true);
          avisarDoCarrinho(avisos);
        }
      } catch (err) {
        console.error("[CartContext] ❌ Sync error:", err);
        // Sem a leitura o banco segue desconhecido e a gravação, travada:
        // tenta de novo em vez de seguir como se o carrinho remoto não
        // existisse. Leitura superada por outra mais nova (ou de conta que já
        // saiu) não dispara releitura duplicada nem suja a geração atual.
        if (
          !remotoMescladoRef.current &&
          userIdAtualRef.current === (uidDaLeitura ?? null) &&
          !superada()
        ) {
          agendarReleitura();
        }
      } finally {
        // Leitura de uma conta que já saiu não destrava o carregamento da
        // conta atual (que tem a própria leitura em curso). Destrava a TELA e
        // o carrinho local; a gravação no servidor segue presa a
        // `remotoMesclado`, que só a junção bem-sucedida libera.
        // Leitura superada também não destrava: quem a superou destrava ao
        // terminar, já com o carrinho do banco junto.
        if (userIdAtualRef.current === (uidDaLeitura ?? null) && !superada()) {
          syncLocked.current = false;
          setIsLoading(false);
          isInitialLoad.current = false;
          if (persistenciaLocalPendenteRef.current) {
            setDestravamentosLocais((n) => n + 1);
          }
        }
      }
    },
    [
      userId,
      authLoading,
      renovarPeloCatalogo,
      cancelarReleitura,
      agendarReleitura,
    ],
  );

  useEffect(() => {
    syncFromDBRef.current = syncFromDB;
  }, [syncFromDB]);

  // O botão "Tentar de novo" do aviso de carrinho salvo não lido: mesma
  // releitura de quando a rede volta (zera as falhas e a espera, relê já).
  const relerCarrinhoSalvo = useCallback(async () => {
    if (!userIdAtualRef.current) return;
    falhasDeLeitura.current = 0;
    cancelarReleitura();
    await syncFromDBRef.current(true);
  }, [cancelarReleitura]);

  // O carrinho mudou enquanto um sync ainda esperava o servidor: o efeito
  // de gravação pula (um por vez) e, sem isto, ninguém reagendava ao fim — a
  // alteração só ia ao banco na próxima mudança do carrinho. O contador
  // reabre o efeito com o carrinho de agora quando o sync em voo termina.
  // Declarados ANTES do efeito de troca de conta (evita TDZ) para que a troca
  // zere reenvio, contagem de falhas e timer pendente da conta anterior.
  const reenvioDevido = useRef(false);
  const [reenvio, setReenvio] = useState(0);
  const pedirReenvioSeDevido = useCallback(() => {
    if (!reenvioDevido.current) return;
    reenvioDevido.current = false;
    setReenvio((n) => n + 1);
  }, []);

  // Falha da gravação com o navegador ainda online: o evento `online` que
  // chegou durante a gravação em voo foi ignorado e não vem outro, então a
  // própria falha reagenda — com espera crescente e teto, para um servidor
  // fora do ar não virar laço. Sucesso, evento online, troca de conta e
  // desmonte zeram/cancelam.
  const falhasSeguidas = useRef(0);
  const timerDoReenvio = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelarReenvioAgendado = useCallback(() => {
    if (timerDoReenvio.current === null) return;
    clearTimeout(timerDoReenvio.current);
    timerDoReenvio.current = null;
  }, []);

  // Initial Sync from Supabase
  useEffect(() => {
    // Detection of user change: Reset state if the ID changes (null <-> UUID)
    const currentUserId = userId || null;
    if (currentUserId !== lastSessionUserId.current) {
      console.log(
        "[CartContext] ℹ️ User session changed. Resetting initial load state.",
      );
      // Clean cart state, local storage, and tombstones when logging out or switching user accounts
      if (lastSessionUserId.current !== null) {
        console.log(
          "[CartContext] ℹ️ Cleared old user items and tombstones from state and localStorage to prevent cross-account merge.",
        );
        const vazio: CartItem[] = [];
        cartRef.current = vazio;
        cartLimpoRef.current = vazio;
        setCart(vazio);
        removerSeguro(CART_STORAGE_KEY);
        removerSeguro(CART_ACCOUNT_TOMBSTONES_KEY);
        removerSeguro(CART_GUEST_TOMBSTONES_KEY);
        removerSeguro(CART_CONFIRMADO_KEY);
        definirPersistenciaLocalPendente(false);
      }
      geracaoDoCatalogoRef.current += 1;
      geracaoDaLeituraDaConta.current += 1;
      // Troca de conta/saída não herda nada da sessão anterior: itens,
      // tombstones, cotação de frete e endereço escolhido.
      setEnderecoSelecionadoId(null);
      setSelectedShippingOption(null);
      setShippingCep(null);
      isInitialLoad.current = true;
      syncLocked.current = true;
      // O carrinho do banco da conta anterior não diz nada sobre o desta.
      remotoMescladoRef.current = false;
      setRemotoMesclado(false);
      retratoAlinhado.current = null;
      entradasAlinhadas.current = null;
      linhasLidasDoBanco.current = new Map();
      falhasDeLeitura.current = 0;
      cancelarReleitura();
      // Gravação em voo, retrato gravado e retentativas da conta anterior não
      // vazam para a próxima conta nem travam o envio dela.
      gravacaoEmVooRef.current = null;
      syncPending.current = false;
      lastSyncedCart.current = "";
      reenvioDevido.current = false;
      falhasSeguidas.current = 0;
      cancelarReenvioAgendado();
      // Conta nova a ler: o carrinho NÃO é "vazio" enquanto a leitura não volta
      // (o `finally` do `syncFromDB`, ou o tempo-limite, desliga de novo).
      if (currentUserId) setIsLoading(true);
      setContaAberta(currentUserId);
      lastSessionUserId.current = currentUserId;
    }

    syncFromDB();
  }, [
    userId,
    syncFromDB,
    setEnderecoSelecionadoId,
    setSelectedShippingOption,
    setShippingCep,
    cancelarReleitura,
    cancelarReenvioAgendado,
    definirPersistenciaLocalPendente,
  ]);

  // Leitura inicial que ainda não teve sucesso: o que sobra de gatilho além da
  // espera crescente é a rede voltar ou o app voltar a ficar visível.
  // Leitura inicial JÁ feita, SEM conta: ao voltar do segundo plano o que pode
  // ter mudado é o catálogo (preço, promoção, pausa, estoque) — relê só ele, no
  // máximo a cada `INTERVALO_MIN_RENOVAR_VISIVEL_MS`.
  // Leitura inicial JÁ feita, COM conta: o carrinho do banco também pode ter
  // mudado (outro aparelho pôs ou tirou uma linha) e o aviso ao vivo que chegou
  // com o socket caído (celular em segundo plano, rede trocada) não é
  // reenviado. Sem reler, a próxima edição gravava o carrinho velho inteiro e
  // a RPC (que substitui o carrinho salvo) apagava a linha do outro aparelho.
  // A releitura é a MESMA do aviso ao vivo (`syncFromDB(true)`: edição pendente
  // daqui nunca é sobrescrita; sem ela o banco manda) e já traz o catálogo
  // junto, então substitui a leitura só do catálogo.
  const ultimaRenovacaoVisivel = useRef(0);
  useEffect(() => {
    const reler = () => {
      if (!userId) {
        if (authLoading || haChaveDoPedidoVigente(null)) return;
        void renovarPeloCatalogo({ respeitarPedidoPendente: true });
        return;
      }
      if (remotoMescladoRef.current) {
        // A rede voltou: o aviso ao vivo que passou com ela fora se perdeu. O
        // carrinho não muda por baixo com pedido sem confirmação (ver abaixo).
        if (authLoading || haChaveDoPedidoVigente(userId)) return;
        void syncFromDB(true);
        return;
      }
      falhasDeLeitura.current = 0;
      cancelarReleitura();
      void syncFromDB(true);
    };
    const aoFicarVisivel = () => {
      if (document.visibilityState !== "visible") return;
      if (authLoading) return;
      if (userId && !remotoMescladoRef.current) {
        reler();
        return;
      }
      const agora = Date.now();
      if (
        agora - ultimaRenovacaoVisivel.current <
        INTERVALO_MIN_RENOVAR_VISIVEL_MS
      ) {
        return;
      }
      // Pedido enviado e ainda sem confirmação: o carrinho (e a chave do
      // pedido, que nasce dele) não muda por baixo — senão o novo "Finalizar"
      // criaria um SEGUNDO pedido. A confirmação libera; sem ela, a chave
      // vence sozinha em 30 min (uma recusa também espera esse prazo).
      if (haChaveDoPedidoVigente(userId ?? null)) return;
      ultimaRenovacaoVisivel.current = agora;
      if (userId) {
        void syncFromDB(true);
        return;
      }
      void renovarPeloCatalogo({ respeitarPedidoPendente: true });
    };
    window.addEventListener("online", reler);
    document.addEventListener("visibilitychange", aoFicarVisivel);
    return () => {
      window.removeEventListener("online", reler);
      document.removeEventListener("visibilitychange", aoFicarVisivel);
    };
  }, [userId, authLoading, syncFromDB, cancelarReleitura, renovarPeloCatalogo]);
  useEffect(
    () => () => {
      geracaoDaLeituraDaConta.current += 1;
      geracaoDoCatalogoRef.current += 1;
      cancelarReleitura();
    },
    [cancelarReleitura],
  );

  // Realtime subscription for cart updates
  useEffect(() => {
    if (!userId) return;

    const cartBc = criarCanalDeAbas("ikcous_cart_sync");
    const nomeDoCanal = `cart:${userId}`;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    // Estado do canal DESTA assinatura: o primeiro SUBSCRIBED não relê (o
    // carrinho foi lido na entrada); o que volta depois de uma queda, sim.
    let jaAssinou = false;
    let caiu = false;
    let cancelado = false;

    if (isLeader) {
      console.log(
        "[CartContext-Realtime] Leader tab subscribing to cart_items...",
      );
      abrirAposSaidaDoCanal(
        nomeDoCanal,
        () => !cancelado,
        () => {
          channel = supabase
            .channel(nomeDoCanal)
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "cart_items",
                filter: `user_id=eq.${userId}`,
              },
              (payload) => {
                if (cancelado) return;
                console.log(
                  "[CartContext-Realtime] Cart changed in database:",
                  payload.eventType,
                );
                // 1. Fetch fresh cart from DB
                void syncFromDBRef.current(true);
                // 2. Notify other tabs
                cartBc?.postMessage({ type: "cart_update" });
              },
            )
            .subscribe((status: string) => {
              if (cancelado) return;
              if (status !== "SUBSCRIBED") {
                // Queda do canal (a rede segue "online": nem `online` nem
                // `visibilitychange` disparam). O aviso que passou com ele fora
                // não é reenviado.
                if (jaAssinou) caiu = true;
                return;
              }
              const eraReconexao = jaAssinou && caiu;
              jaAssinou = true;
              caiu = false;
              if (!eraReconexao) return;
              // Mesmas travas das outras releituras (ver o efeito `reler`).
              if (authLoadingRef.current || haChaveDoPedidoVigente(userId))
                return;
              void syncFromDBRef.current(true);
              cartBc?.postMessage({ type: "cart_update" });
            });
        },
      );
    } else {
      console.log(
        "[CartContext-Realtime] Secondary tab listening to BroadcastChannel...",
      );
      if (cartBc) {
        cartBc.onmessage = (event) => {
          if (cancelado) return;
          if (event.data?.type === "cart_update") {
            console.log(
              "[CartContext-Realtime-Secondary] Received cart update broadcast",
            );
            void syncFromDBRef.current(true);
          }
        };
      }
    }

    return () => {
      cancelado = true;
      if (channel) {
        void registrarSaidaDoCanal(nomeDoCanal, channel);
      }
      if (cartBc) {
        cartBc.onmessage = null;
        cartBc.close();
      }
    };
  }, [userId, isLeader]);

  const agendarReenvioAposFalha = useCallback(() => {
    falhasSeguidas.current += 1;
    if (falhasSeguidas.current > MAX_REENVIOS_APOS_FALHA) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    cancelarReenvioAgendado();
    const espera = Math.min(
      ESPERA_BASE_REENVIO_MS * 2 ** (falhasSeguidas.current - 1),
      ESPERA_MAX_REENVIO_MS,
    );
    timerDoReenvio.current = setTimeout(() => {
      timerDoReenvio.current = null;
      if (!syncPending.current) pedirReenvioSeDevido();
    }, espera);
  }, [cancelarReenvioAgendado, pedirReenvioSeDevido]);

  useEffect(() => {
    const aoVoltarOnline = () => {
      // Conexão nova: recomeça a contagem de falhas.
      falhasSeguidas.current = 0;
      cancelarReenvioAgendado();
      if (!syncPending.current) pedirReenvioSeDevido();
    };
    window.addEventListener("online", aoVoltarOnline);
    return () => {
      window.removeEventListener("online", aoVoltarOnline);
      gravacaoEmVooRef.current = null;
      cancelarReenvioAgendado();
    };
  }, [pedirReenvioSeDevido, cancelarReenvioAgendado]);

  // Sync back to Supabase (Atomic-ish Strategy)
  const syncToDB = useCallback(
    async (currentCart: CartItem[], immediate = false) => {
      if (!user || authLoading || isInitialLoad.current || syncLocked.current)
        return;
      // Banco ainda desconhecido (a leitura inicial não teve sucesso): gravar
      // agora apagaria o carrinho salvo da conta (ver `remotoMesclado`).
      if (!remotoMescladoRef.current) return;

      const cartHash = JSON.stringify(currentCart);
      // Lápide pendente cuja linha não está no carrinho obriga a gravar mesmo
      // com o carrinho igual ao último enviado (ex.: pôs e tirou antes da
      // gravação de 1 s). Sem isso ela ficava pendente por até 7 dias e
      // escondia o mesmo item posto depois por OUTRO aparelho -- a gravação
      // seguinte daqui o apagava do banco. Só o sucesso de uma gravação a
      // confirma; a leitura não (ela não sabe se uma gravação daqui com a
      // linha ainda vai chegar ao banco).
      if (
        cartHash === lastSyncedCart.current &&
        !immediate &&
        !temLapidePendenteFora(user.id, currentCart)
      ) {
        return;
      }

      const minhaGravacao = Symbol();
      const uidDoEnvio = user.id;
      const aindaEhDona = () =>
        gravacaoEmVooRef.current === minhaGravacao &&
        userIdAtualRef.current === uidDoEnvio;

      gravacaoEmVooRef.current = minhaGravacao;
      syncPending.current = true;
      geracaoDaGravacao.current += 1;
      try {
        // Verify session before syncing to avoid transient auth errors
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!aindaEhDona()) return;
        if (!session) {
          console.log(
            "[CartContext] Bypassing sync: session not active/ready in client",
          );
          syncPending.current = false;
          // A sessão ainda não voltou: a gravação fica devendo e tenta de novo
          // pela mesma escada de esperas da falha (antes só a PRÓXIMA mudança
          // do carrinho a refazia, e a remoção ficava sem gravar).
          reenvioDevido.current = true;
          agendarReenvioAposFalha();
          return;
        }

        // A RPC grava em `auth.uid()` da sessão de AGORA: se ela já é de
        // outro usuário (troca de conta entre montar o carrinho e enviá-lo),
        // o carrinho de `user` substituiria o dessa conta no banco.
        const donoDaSessao = session.user?.id;
        if (donoDaSessao && donoDaSessao !== uidDoEnvio) {
          console.warn(
            "[CartContext] Sync abortado: a sessão ativa é de outro usuário.",
          );
          syncPending.current = false;
          pedirReenvioSeDevido();
          return;
        }

        console.log("[CartContext] 📤 Syncing to Supabase...");
        // As lápides que saem com ESTA gravação: o sucesso dela as confirma.
        const lapidesNoEnvio = loadTombstones(uidDoEnvio);
        const itemMap = new Map<string, any>();
        currentCart.forEach((item) => {
          // `cart_items.variant_id` é texto e único por usuário+produto: leva
          // a chave da linha, então "Azul-P" e "Azul-M" são duas linhas.
          const variantId = chaveDaLinha(item);
          const key = `${item.product.id}-${variantId}`;
          if (itemMap.has(key)) {
            itemMap.get(key).quantity += item.quantity;
          } else {
            itemMap.set(key, {
              product_id: item.product.id,
              variant_id: variantId,
              quantity: item.quantity,
              variant_names: item.variantNames || null,
            });
          }
        });
        // Hora de aparelho não vai ao banco. A linha que segue igual à que a
        // última leitura trouxe devolve o carimbo do PRÓPRIO banco (ele não
        // muda para quem ainda compara carimbos, como o app antigo em outro
        // aparelho); a linha nova ou mudada vai sem `updated_at` e o
        // `sync_cart_atomic` grava a hora do servidor (o COALESCE dele).
        for (const [key, linha] of itemMap) {
          const lida = linhasLidasDoBanco.current.get(key);
          if (lida?.updatedAt && lida.quantity === linha.quantity) {
            linha.updated_at = lida.updatedAt;
          }
        }

        // Rede pendurada: sem prazo a trava `syncPending` ficava ligada para
        // sempre. Estourou = falha recuperável pelo `catch` de sempre (solta a
        // trava e reagenda); a resposta tardia desta chamada é descartada.
        const { error: syncError } = await aguardarComPrazo(
          (supabase.rpc as any)("sync_cart_atomic", {
            p_cart_items: Array.from(itemMap.values()),
          }) as Promise<{ error: unknown }>,
          PRAZO_DE_GRAVAR_O_CARRINHO_MS,
          () => erroDeConsultaSemResposta(),
        );

        if (!aindaEhDona()) return;
        if (syncError) throw syncError;
        lastSyncedCart.current = cartHash;
        // O banco acabou de receber ESTE carrinho (a conta ainda é a mesma).
        retratoAlinhado.current = retratoDoCarrinho(currentCart);
        entradasAlinhadas.current = new Set(entradasDoCarrinho(currentCart));
        guardarConfirmado(uidDoEnvio, currentCart);
        confirmarLapides(uidDoEnvio, lapidesNoEnvio, new Set(itemMap.keys()));
        falhasSeguidas.current = 0;
        syncPending.current = false;
        pedirReenvioSeDevido();
      } catch (err) {
        if (!aindaEhDona()) return;
        console.error("[CartContext] ❌ DB Sync Failed:", err);
        syncPending.current = false;
        // Offline, o evento online retoma a gravação que falhou; online, o
        // reagendamento limitado abaixo cobre o evento que já passou.
        reenvioDevido.current = true;
        agendarReenvioAposFalha();
      } finally {
        if (gravacaoEmVooRef.current === minhaGravacao) {
          gravacaoEmVooRef.current = null;
          syncPending.current = false;
          geracaoDaGravacao.current += 1;
        }
      }
    },
    [user, authLoading, pedirReenvioSeDevido, agendarReenvioAposFalha],
  );

  useEffect(() => {
    if (isInitialLoad.current || syncLocked.current) return;

    const timer = setTimeout(() => {
      if (!remotoMescladoRef.current) {
        // A cliente mexeu no carrinho e o banco ainda é desconhecido: não
        // grava, relê. Se a leitura voltar, a junção muda o carrinho e este
        // efeito grava a união.
        if (user) void syncFromDB(true);
        return;
      }
      if (!syncPending.current) {
        syncToDB(cart);
      } else {
        reenvioDevido.current = true;
      }
    }, 1000);

    return () => clearTimeout(timer);
    // `reenvio` reabre o efeito quando o sync em voo termina (ver acima).
  }, [cart, syncToDB, reenvio, syncFromDB, user]);

  const addToCart = useCallback(
    (
      product: Product,
      quantity = 1,
      variantIdInput?: string,
      variantNamesInput?: string,
    ) => {
      // Session check removed to allow Guest Cart
      // Guest cart will be synced to DB once user logs in via syncFromDB logic
      if (!user || !user.id) {
        console.log("[CartContext] ℹ️ Guest adding to cart.");
      }

      const qToAdd = Math.max(Number(quantity) || 1, 1);
      // O parâmetro é a chave da linha: um id, ou `idA~idB` no produto de duas
      // escolhas separadas (escolhas-do-item.ts).
      const { variantId, outrasVariantIds } = separarChave(variantIdInput);
      const variantNames = variantNamesInput || undefined;

      console.log(
        `[CartContext-Trace] 🛒 addToCart confirmed for ${product.id}.`,
      );

      // O resultado sai AGORA, do carrinho que a pessoa vê (o estado do React só
      // se resolve depois): a vitrine precisa saber já se algo entrou. O
      // `cartRef` é adiantado para o toque seguinte, ainda no mesmo instante,
      // enxergar este -- o efeito do `cart` o realinha com o estado de verdade.
      const previsto = somarAoCarrinho(
        cartRef.current,
        product,
        qToAdd,
        variantId,
        outrasVariantIds,
        variantNames,
      );
      if (previsto.aviso === AVISO_DO_TETO_DE_LINHAS) avisarTetoDeLinhas();
      else if (previsto.aviso) toast.error(previsto.aviso);
      cartRef.current = previsto.cart;
      if (previsto.entrou > 0) {
        if (syncLocked.current || isInitialLoad.current) {
          definirPersistenciaLocalPendente(true);
        }
        esquecerLapide(
          userIdAtualRef.current,
          chaveDoItem({ product, variantId, outrasVariantIds }),
        );
      }
      setCart(
        (prev) =>
          somarAoCarrinho(
            prev,
            product,
            qToAdd,
            variantId,
            outrasVariantIds,
            variantNames,
          ).cart,
      );
      return previsto.entrou;
    },
    [user, definirPersistenciaLocalPendente],
  );

  // Contador que o esvaziar do carrinho (`clearCart`) incrementa: um "Desfazer"
  // de antes do esvaziamento não devolve nada a um carrinho que a pessoa (ou a
  // conclusão da compra) acabou de zerar.
  const geracaoDoCarrinhoRef = useRef(0);

  // "Desfazer" da lixeira: devolve a linha tirada, com a quantidade, a variação e
  // a posição de antes. Reaproveita a mecânica que já existe -- a linha volta
  // com carimbo novo (mais novo que a lápide, então a junção não a apaga) e a
  // lápide dessa linha sai, para não ficar valendo contra o item devolvido; o
  // envio ao banco é o do efeito de sempre, sem estado novo.
  const restaurarLinhaRemovida = useCallback(
    (removida: {
      item: CartItem;
      indice: number;
      key: string;
      deletedAt: number;
      uid: string | null;
      geracao: number;
    }) => {
      // Outra conta entrou/saiu ou o carrinho foi esvaziado depois da tirada: o
      // item é de outro momento, não se devolve.
      if (
        userIdAtualRef.current !== removida.uid ||
        geracaoDoCarrinhoRef.current !== removida.geracao
      ) {
        toast.info("Não deu para desfazer: o carrinho mudou.");
        return;
      }
      const atual = cartRef.current;
      // Já voltou (Desfazer repetido, ou a pessoa pôs o produto de novo): não
      // soma quantidade por cima do que ela mesma escolheu.
      if (atual.some((linha) => chaveDoItem(linha) === removida.key)) {
        toast.info("Esse produto já está no carrinho.");
        return;
      }
      // A vaga que a tirada abriu pode ter sido ocupada por outro produto:
      // devolver a linha passaria do teto de linhas por pedido.
      if (atual.length >= MAX_LINHAS_DO_CARRINHO) {
        avisarTetoDeLinhas();
        return;
      }
      // O estoque de hoje, descontado o que as outras linhas levam da mesma
      // variação (a regra única do addToCart/updateQuantity).
      const cabe = estoqueDaLinha(
        removida.item.product,
        removida.item.variantId,
        removida.item.outrasVariantIds,
        atual,
      );
      if (cabe <= 0) {
        toast.error("Este produto está esgotado.");
        return;
      }
      const quantity = Math.min(removida.item.quantity, cabe);
      if (quantity < removida.item.quantity) {
        toast.info(`Devolvemos ${quantity} (limite do estoque).`);
      }
      // Só a lápide que ESTA tirada gravou; a de outra tirada, não.
      const tombstones = loadTombstones(removida.uid);
      if (tombstones.get(removida.key)?.deletedAt === removida.deletedAt) {
        tombstones.delete(removida.key);
        saveTombstones(removida.uid, tombstones);
      }
      const devolvida: CartItem = {
        ...removida.item,
        quantity,
        lastModifiedAt: Date.now(),
      };
      const prevista = [...atual];
      prevista.splice(Math.min(removida.indice, atual.length), 0, devolvida);
      cartRef.current = prevista;
      if (syncLocked.current || isInitialLoad.current) {
        definirPersistenciaLocalPendente(true);
      }
      setCart((prev) => {
        if (
          prev.some((linha) => chaveDoItem(linha) === removida.key) ||
          prev.length >= MAX_LINHAS_DO_CARRINHO
        ) {
          return prev;
        }
        const proxima = [...prev];
        proxima.splice(Math.min(removida.indice, prev.length), 0, devolvida);
        return proxima;
      });
    },
    [definirPersistenciaLocalPendente],
  );

  const removeFromCart = useCallback(
    (
      productId: string,
      variantIdInput?: string,
      opcoes?: { silencioso?: boolean; comDesfazer?: boolean },
    ) => {
      const chave = normalizarChave(variantIdInput);
      // Record tombstone so offline merge doesn't resurrect this item
      const key = `${productId}-${chave}`;
      const deletedAt = Date.now();
      // A linha como está AGORA, para o "Desfazer" poder devolvê-la.
      const indice = opcoes?.comDesfazer
        ? cartRef.current.findIndex((item) => chaveDoItem(item) === key)
        : -1;
      const item = indice >= 0 ? cartRef.current.at(indice) : undefined;
      const uid = userIdAtualRef.current;
      const tombstones = loadTombstones(uid);
      tombstones.set(key, novaLapide(uid, key, deletedAt));
      saveTombstones(uid, tombstones);
      const proximo = cartRef.current.filter(
        (linha) => chaveDoItem(linha) !== key,
      );
      const removeu = proximo.length !== cartRef.current.length;
      cartRef.current = proximo;
      if (removeu && (syncLocked.current || isInitialLoad.current)) {
        definirPersistenciaLocalPendente(true);
      }
      setCart((prev) => prev.filter((linha) => chaveDoItem(linha) !== key));
      if (opcoes?.silencioso) {
        // Tirada por conclusão de compra: um "Desfazer" ainda na tela não
        // pode devolver linha antiga por cima do carrinho que a compra limpou.
        geracaoDoCarrinhoRef.current += 1;
        return;
      }
      if (item) {
        const removida = {
          item,
          indice,
          key,
          deletedAt,
          uid,
          geracao: geracaoDoCarrinhoRef.current,
        };
        toast.info("Produto removido do carrinho", {
          duration: DURACAO_DO_DESFAZER_MS,
          action: {
            label: "Desfazer",
            onClick: () => restaurarLinhaRemovida(removida),
          },
        });
        return;
      }
      toast.info("Produto removido do carrinho");
    },
    [restaurarLinhaRemovida, definirPersistenciaLocalPendente],
  );

  const updateQuantity = useCallback(
    (productId: string, quantity: number, variantIdInput?: string) => {
      const chave = normalizarChave(variantIdInput);
      if (quantity <= 0) {
        removeFromCart(productId, chave);
        return;
      }

      const uid = userIdAtualRef.current;
      const previsto = atualizarQuantidadeNoCarrinho(
        cartRef.current,
        productId,
        quantity,
        chave,
      );
      if (previsto.aviso) toast.error(previsto.aviso);
      if (previsto.chaveEsgotada) {
        const tombstones = loadTombstones(uid);
        tombstones.set(
          previsto.chaveEsgotada,
          novaLapide(uid, previsto.chaveEsgotada, Date.now()),
        );
        saveTombstones(uid, tombstones);
      } else if (previsto.chaveAtualizada) {
        esquecerLapide(uid, previsto.chaveAtualizada);
      }
      cartRef.current = previsto.cart;
      if (
        (previsto.chaveEsgotada || previsto.chaveAtualizada) &&
        (syncLocked.current || isInitialLoad.current)
      ) {
        definirPersistenciaLocalPendente(true);
      }
      setCart(
        (prev) =>
          atualizarQuantidadeNoCarrinho(prev, productId, quantity, chave).cart,
      );
    },
    [removeFromCart, definirPersistenciaLocalPendente],
  );

  const clearCart = useCallback(
    (opcoes?: { silencioso?: boolean }) => {
      geracaoDoCarrinhoRef.current += 1;
      // Tombstone all current items before clearing
      const uid = userIdAtualRef.current;
      const tombstones = loadTombstones(uid);
      const now = Date.now();
      cartRef.current.forEach((item) => {
        const key = chaveDoItem(item);
        tombstones.set(key, novaLapide(uid, key, now));
      });
      saveTombstones(uid, tombstones);
      const vazio: CartItem[] = [];
      cartRef.current = vazio;
      cartLimpoRef.current = vazio;
      setCart(vazio);
      setSelectedShippingOption(null);
      setShippingCep(null);
      const sessao = sessionStorageSeguro();
      // Carrinho vazio: a marca de "escolhi retirar" era dele.
      limparRetiradaEscolhida(sessao);
      const rascunho = lerRascunhoDoCheckout(sessao);
      if (rascunho) {
        salvarRascunhoDoCheckout(sessao, {
          ...rascunho,
          cupom: null,
          contaDoCupom: null,
          trocoPara: undefined,
        });
      }
      removerSeguro(CART_STORAGE_KEY);
      definirPersistenciaLocalPendente(false);
      if (!opcoes?.silencioso) toast.info("Carrinho limpo");
    },
    [
      setSelectedShippingOption,
      setShippingCep,
      definirPersistenciaLocalPendente,
    ],
  );

  // Só a compra de visitante usa esta ação: com conta, o checkout mantém
  // a limpeza e a sincronização com o banco no caminho de sempre.
  const concluirCompra = useCallback(
    (
      itensEnviados: readonly CartItem[],
      incluirQuantidadeReduzida = false,
    ): CartItem[] => {
      if (userIdAtualRef.current) return [];
      const enviadas = new Map(
        itensEnviados.map((item) => [chaveDoItem(item), item.quantity]),
      );
      let salvo: CartItem[] | null = null;
      try {
        const texto = localStorage.getItem(CART_STORAGE_KEY);
        salvo = texto === null ? [] : carrinhoDoTextoSalvo(texto);
      } catch {
        // Sem ler o carrinho compartilhado, não há como gravá-lo sem risco.
      }

      const agora = Date.now();
      const retirados: CartItem[] = [];
      const chavesRemovidas: string[] = [];
      const restantes = (salvo ?? cartRef.current).flatMap((linha) => {
        const chave = chaveDoItem(linha);
        const quantidade = enviadas.get(chave);
        if (
          quantidade === undefined ||
          (quantidade > linha.quantity && !incluirQuantidadeReduzida)
        ) {
          return [linha];
        }
        if (quantidade < linha.quantity) {
          retirados.push({ ...linha, quantity: quantidade });
          return [
            {
              ...linha,
              quantity: linha.quantity - quantidade,
              lastModifiedAt: agora,
            },
          ];
        }
        retirados.push(linha);
        chavesRemovidas.push(chave);
        return [];
      });
      // A outra aba recebe só o que sobrou, não um esvaziamento temporário.
      // O efeito de persistência não repete esta gravação em outro render.
      if (salvo && retirados.length > 0) {
        if (restantes.length === 0) removerSeguro(CART_STORAGE_KEY);
        else gravarSeguro(CART_STORAGE_KEY, JSON.stringify(restantes));
      }
      geracaoDoCarrinhoRef.current += 1;
      cartPersistidoNaConclusaoRef.current = restantes;
      definirPersistenciaLocalPendente(false);
      cartRef.current = restantes;
      setCart(restantes);
      setSelectedShippingOption(null);
      setShippingCep(null);
      // Pedido concluído: a escolha de retirar acabou junto com a compra.
      limparRetiradaEscolhida(sessionStorageSeguro());
      // Só marque como removida a linha que não deixou unidades no carrinho.
      if (chavesRemovidas.length > 0) {
        const lapides = loadTombstones(null);
        for (const chave of chavesRemovidas) {
          lapides.set(chave, novaLapide(null, chave, agora));
        }
        saveTombstones(null, lapides);
      }
      return retirados;
    },
    [
      setSelectedShippingOption,
      setShippingCep,
      definirPersistenciaLocalPendente,
    ],
  );

  // A ESCOLHA de frete (e o CEP dela) vale para uma composição específica de
  // carrinho: quais PRODUTOS e quais VARIAÇÕES. Mudou um deles, a lista de
  // opções da próxima cotação pode nem trazer mais o id escolhido, e a
  // escolha anterior cai (exceto a retirada escolhida pela cliente: ver o
  // efeito abaixo). A QUANTIDADE fica de fora de propósito: ela muda o
  // VALOR do frete, não a escolha da cliente — apagar a escolha (inclusive a
  // "Retirada na loja") a cada toque em "+" punha a entrega mais barata no
  // lugar do que ela tinha tocado. Quem refaz o valor com a quantidade nova é
  // a ShippingCalculator (recota com debounce e devolve o objeto fresco da
  // MESMA modalidade, com a origem preservada).
  const composicaoDoCarrinho = React.useMemo(
    () =>
      cart
        .map((i) => [i.product.id, chaveDaLinha(i)].join(":"))
        .sort()
        .join("|"),
    [cart],
  );

  // R2-5 (CONTRATO-1.5.7.md §8, escopo do pacote C): "a seleção cujo id
  // sumiu é limpa" — mudou o carrinho, a lista de opções que a próxima
  // cotação devolve pode nem trazer mais o id escolhido, e o efeito abaixo
  // limpa a seleção junto com a composição. Exceção: se a cliente escolheu
  // "Retirada na loja" (e o carrinho não ficou vazio), a retirada não
  // depende dos itens e sobrevive junto com o CEP para a recotação (se a
  // loja deixar de oferecer retirada, a calculadora troca para a mais barata
  // e avisa). Só a quantidade não dispara: a dependência não leva quantidade.
  useEffect(() => {
    setEscolhaDoFrete((atual) => {
      if (
        composicaoDoCarrinho !== "" &&
        atual.daCliente &&
        ehRetiradaNaLoja(atual.opcao?.id)
      ) {
        return atual;
      }
      if (atual.opcao === null && !atual.daCliente && atual.cep === null) {
        return atual;
      }
      return { opcao: null, daCliente: false, cep: null };
    });
  }, [composicaoDoCarrinho]);

  const cartTotal = React.useMemo(() => {
    return cart.reduce((total, item) => {
      // Laudo 31/08 (menor E): a regra do preço era copiada em quatro telas
      // como `priceOverride || product.price` — e `||` trata 0 como
      // ausência, cobrando o preço cheio de uma variação-brinde que o
      // servidor (COALESCE) recusava com "os valores mudaram". A regra
      // única agora mora em `precoVendido`.
      return (
        total +
        precoVendido(
          item.product,
          item.product.variants?.find((v) => v.id === item.variantId),
        ) *
          item.quantity
      );
    }, 0);
  }, [cart]);

  const cartCount = React.useMemo(() => {
    return cart.reduce((count, item) => count + item.quantity, 0);
  }, [cart]);

  // O item marcado `product.freeShipping` só vale DENTRO do preset local
  // "por_produto" (ou do equivalente nacional) — `precoFinalDaOpcao` já
  // aplica essa regra; aqui só extraímos o fato do carrinho.
  const temItemMarcado = React.useMemo(
    () => cart.some((item) => item.product.freeShipping),
    [cart],
  );

  // FRETE V3 (T3, 23/09/2026 — plano estrategias-de-frete-local-e-nacional):
  // `shippingFee`/`freteGratis` deixam de ser um veredito GLOBAL do
  // carrinho (a cópia antiga aplicava a regra local a QUALQUER modalidade,
  // inclusive transportadora — o bug que esta frente corrige) e passam a
  // ser o preço FINAL da OPÇÃO ESCOLHIDA: local recalcula aqui (mesma regra
  // de sempre, via `precoFinalDaOpcao`); nacional só repassa o que a edge já
  // mandou pronto (contrato §3, front nunca recalcula preço de
  // transportadora). Sem opção escolhida, não há preço na mesa — mesmo
  // espírito de "frete indefinido" que já existia (FRETE CHUTADO, laudo
  // caça-bugs 30/08).
  const shippingFee = React.useMemo(() => {
    if (cart.length === 0) return 0;
    if (!selectedShippingOption) return config.shippingFee;
    return precoFinalDaOpcao(selectedShippingOption, {
      config,
      subtotal: cartTotal,
      temItemMarcado,
    });
  }, [cart.length, selectedShippingOption, config, cartTotal, temItemMarcado]);

  // O VEREDITO ÚNICO "este carrinho sai grátis?" agora É o preço final da
  // opção escolhida ser zero — nunca mais um booleano solto que ignora QUAL
  // modalidade está na mesa (lição #53: a cópia antiga fazia o
  // ShippingCalculator carimbar GRÁTIS em toda cotação de transportadora
  // sempre que a regra LOCAL batia, mesmo a cliente estando fora da
  // cidade). Sem opção escolhida, ainda não há veredito — `false` (nunca
  // "grátis" antes de existir uma escolha).
  const freteGratis = React.useMemo(() => {
    if (cart.length === 0) return false;
    return shippingFee === 0 && !!selectedShippingOption;
  }, [cart.length, shippingFee, selectedShippingOption]);

  // Quanto a opção escolhida ECONOMIZOU do preço cheio — grátis local (o
  // que a taxa cobraria) ou desconto nacional (`precoCheio − price`). Zero
  // sem escolha ou sem desconto algum.
  const descontoDoFrete = React.useMemo(() => {
    if (!selectedShippingOption) return 0;
    return economiaDaOpcao(selectedShippingOption, {
      config,
      subtotal: cartTotal,
      temItemMarcado,
    });
  }, [selectedShippingOption, config, cartTotal, temItemMarcado]);

  // FRETE INDEFINIDO: sem opção escolhida, não existe preço — a guarda de
  // Finalizar (`finalizarBloqueadoPorFrete`) já exige a escolha antes de
  // fechar o pedido, então "indefinido" é exatamente "não escolheu ainda"
  // (nunca mais uma leitura à parte da regra de grátis).
  const freteIndefinido = React.useMemo(() => {
    if (cart.length === 0) return false;
    return !selectedShippingOption;
  }, [cart.length, selectedShippingOption]);

  const cartTotalRef = useRef(cartTotal);
  const cartCountRef = useRef(cartCount);
  useEffect(() => {
    cartTotalRef.current = cartTotal;
    cartCountRef.current = cartCount;
  }, [cartTotal, cartCount]);

  const getCartTotal = useCallback(() => cartTotalRef.current, []);

  const getCartCount = useCallback(() => cartCountRef.current, []);

  // Tem conta, a leitura inicial desta conta já abriu e já destravou, mas o
  // carrinho do banco não foi mesclado: lista vazia aqui NÃO é carrinho vazio.
  const carrinhoSalvoNaoLido =
    !!userId && contaAberta === userId && !remotoMesclado && !isLoading;

  const stateValue = React.useMemo(
    () => ({
      cart,
      isLoading,
      carrinhoSalvoNaoLido,
      cartTotal,
      cartCount,
      shippingFee,
      freteGratis,
      descontoDoFrete,
      freteIndefinido,
      selectedShippingOption,
      freteEscolhidoPelaCliente,
      shippingCep,
      enderecoSelecionadoId,
      enderecoEscolhidoPelaCliente,
    }),
    [
      cart,
      isLoading,
      carrinhoSalvoNaoLido,
      cartTotal,
      cartCount,
      shippingFee,
      freteGratis,
      descontoDoFrete,
      freteIndefinido,
      selectedShippingOption,
      freteEscolhidoPelaCliente,
      shippingCep,
      enderecoSelecionadoId,
      enderecoEscolhidoPelaCliente,
    ],
  );

  const actionsValue = React.useMemo(
    () => ({
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      concluirCompra,
      getCartTotal,
      getCartCount,
      setSelectedShippingOption,
      setShippingCep,
      setEnderecoSelecionadoId,
      renovarCarrinhoPeloCatalogo: renovarPeloCatalogo,
      relerCarrinhoSalvo,
    }),
    [
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      concluirCompra,
      getCartTotal,
      getCartCount,
      setSelectedShippingOption,
      setShippingCep,
      setEnderecoSelecionadoId,
      renovarPeloCatalogo,
      relerCarrinhoSalvo,
    ],
  );

  const contextValue = React.useMemo(
    () => ({
      ...stateValue,
      ...actionsValue,
    }),
    [stateValue, actionsValue],
  );

  return (
    <CartStateContext.Provider value={stateValue}>
      <CartActionsContext.Provider value={actionsValue}>
        <CartContext.Provider value={contextValue}>
          {children}
        </CartContext.Provider>
      </CartActionsContext.Provider>
    </CartStateContext.Provider>
  );
}

export const useCartState = () => {
  const context = React.useContext(CartStateContext);
  if (context === undefined) {
    throw new Error("useCartState must be used within a CartProvider");
  }
  return context;
};

export const useCartActions = () => {
  const context = React.useContext(CartActionsContext);
  if (context === undefined) {
    throw new Error("useCartActions must be used within a CartProvider");
  }
  return context;
};

export const useCartContext = () => {
  const context = React.useContext(CartContext);
  if (context === undefined) {
    throw new Error("useCartContext must be used within a CartProvider");
  }
  return context;
};
