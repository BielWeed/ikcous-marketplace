// Tarefa C3.1 (plano docs/superpowers/plans/2026-09-15-super-atualizacao-do-app.md,
// seção 5.3): o CÉREBRO do caixa de balcão, isolado da tela. Tudo que este
// arquivo decide (o que entra no cupom, quando um bipe repetido é ignorado,
// quando o botão "Registrar venda" pode ser clicado, o que sobrevive a um
// F5) é PURO — nenhuma linha aqui chama Supabase, `fetch` nem lê `window`
// fora do próprio hook (`useVendaPresencial`, no fim do arquivo, que é a
// única parte impura: `localStorage` e o relógio do JS). A tela de C3.2 é
// burra de propósito: ela só mostra o `estado` e despacha ações.
//
// DECISÕES DO DONO que este arquivo aplica (contexto da tarefa):
//  D2 — cliente é "sem cliente", um `user_id` de cliente já cadastrado, ou
//       avulso por nome+WhatsApp. Não se cria conta aqui (v1).
//  D3 — sem rede a venda é RECUSADA, não enfileirada: o rascunho é a única
//       "fila" (o cupom simplesmente não é apagado até o servidor confirmar).
//  D4 — desconto é em REAIS e exige motivo escrito quando > 0.
//
// O preço de cada item vem SEMPRE do que a RPC `buscar_por_codigo_barras`
// devolveu (ou, na busca manual de C3.2, do que `get_admin_products_paged`
// devolveu) — nunca de algo digitado na tela. É por isso que `ItemDoCupom`
// não tem um "preço editável": mudar o preço aqui reabriria a classe de
// defeito que `src/lib/preco-vendido.ts` existe para fechar (override zero
// tratado como ausência de preço).

import { chaveDoItemDoCupom } from "@/hooks/chave-do-item-do-cupom";
import {
  type EfeitoDaFalhaNaDuvida,
  MENSAGEM_DE_REDE_DA_VENDA,
  type PrecoAtualDaVenda,
} from "@/lib/erro-da-venda-presencial";
import { chaveDoUsuario } from "@/lib/fila-offline-por-usuario";
import { hojeEmSaoPaulo } from "@/lib/financeiro";
import { JANELA_DE_REPETICAO_MS } from "@/lib/leitor/debounce-de-leitura";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

// ============================================================================
// PASSO 1 — TIPOS
// ============================================================================

/** As cinco camadas da tela (plano 5.3): cada uma é uma "folha" por cima do
 * cupom, exceto `cupom`, que é a base. */
export type EtapaDaVenda =
  | "cupom"
  | "escolha_de_variacao"
  | "cliente"
  | "fechamento"
  | "recibo";

/** A MESMA lista do union acima, mas em VALOR — é o que permite validar uma
 * etapa vinda de fora do compilador (o rascunho lido do `localStorage`, por
 * exemplo) contra a união fechada, em vez de aceitar qualquer `string`.
 * Achado ANOTADO da rodada de correção: `pareceRascunhoValido` checava só
 * `typeof v.etapa === "string"`, e uma etapa desconhecida (storage
 * adulterada, resíduo de uma versão futura) passava reto — a tela de C3.2
 * escolhe a camada por `estado.etapa` e não desenharia camada nenhuma. */
export const ETAPAS_DA_VENDA: readonly EtapaDaVenda[] = [
  "cupom",
  "escolha_de_variacao",
  "cliente",
  "fechamento",
  "recibo",
];

/** A lista É FECHADA na RPC `registrar_venda_presencial` (migration
 * 20261162000000:262-263) — espelhar aqui em vez de `string` solto é o que
 * faz o TypeScript recusar uma quarta forma de pagamento no build, antes do
 * 22023 do servidor. */
export type FormaDePagamentoDoBalcao = "cash" | "pix" | "card";

/** Um item do cupom em curso. `chave` é a identidade do item NO CUPOM — dois
 * bipes do MESMO produto/variação somam quantidade no MESMO item; produto e
 * variação diferentes nunca colidem porque o `variantId` entra na chave. */
export interface ItemDoCupom {
  /** `${productId}::${variantId ?? ""}` — use `chaveDoItemDoCupom`, não
   * monte a string à mão (é o que garante que C3.1 e C3.2 nunca divirjam
   * do formato). */
  readonly chave: string;
  readonly productId: string;
  readonly variantId: string | null;
  readonly nome: string;
  /** "Tamanho PP" — já montada de `{nome, valor}` da variação; `null` para
   * produto sem variação. */
  readonly variacao: string | null;
  /** Preço vendido, exatamente como o BANCO devolveu. Nunca digitado. */
  readonly preco: number;
  readonly quantidade: number;
  /** Estoque efetivo no momento em que o item entrou/foi atualizado no
   * cupom (ver `estoqueEfetivo`, PASSO 4) — é o teto do `+`. */
  readonly estoque: number;
  /** O instante (ms) em que esse `estoque` foi LIDO no servidor: o do bipe (a
   * resposta chegando), o da busca manual (a consulta da lista PARTINDO) ou o da
   * escolha de variação. Cada lado erra para o lado seguro: a lista, para mais
   * velha; o cupom, para mais novo.
   * É o que deixa uma leitura MAIS NOVA subir o teto (reposição em outro
   * aparelho) sem que uma lista antiga, esquecida na tela, desfaça o freio.
   * Ausente = desconhecido (rascunho de antes do campo): conta como o mais
   * antigo possível, e vale o menor estoque. */
  readonly estoqueLidoEm?: number;
  readonly imagem: string;
}

/** D2: só estes três caminhos. Não existe um quarto "criar conta". */
export type ClienteDaVenda =
  | { readonly tipo: "sem_cliente" }
  | {
      readonly tipo: "cadastrado";
      readonly userId: string;
      readonly nome: string;
      readonly whatsapp: string | null;
    }
  | {
      readonly tipo: "avulso";
      readonly nome: string;
      readonly whatsapp: string;
    };

/** Os quatro avisos que a máquina pode acender para a tela — nenhum deles é
 * uma exceção lançada: são estado, porque a tela precisa continuar viva e
 * bipável logo depois (o balconista não para o turno por causa de um
 * código torto). */
export type AvisoDaVenda =
  | { readonly tipo: "nao_cadastrado"; readonly codigo: string }
  | { readonly tipo: "inativo"; readonly nome: string }
  | {
      readonly tipo: "esgotado";
      readonly nome: string;
      /** Só quando a peça JÁ está na venda e o estoque não é zero: a tela diz
       * "só há N em estoque, e as N já estão nesta venda" em vez de
       * "esgotado" (que seria falso). */
      readonly estoque?: number;
      readonly naVenda?: number;
    }
  | { readonly tipo: "ignorado_repetido"; readonly codigo: string };

/** Uma "opção" da folha de variação — mesma forma que a RPC devolve em
 * `variacoes[]` (migration 20261161000000:316-329). */
export interface OpcaoDeVariacao {
  readonly variant_id: string;
  readonly nome: string;
  readonly valor: string;
  readonly preco: number;
  readonly estoque: number;
  readonly imagem: string | null;
  readonly codigo_barras: string | null;
}

/** O "produto" que a RPC devolve — presente tanto quando `origem` é
 * `'produto'` quanto quando é `'variante'` (a variante sempre vem junto do
 * pai, migration 20261161000000:266-283). */
export interface ProdutoDoCodigo {
  readonly id: string;
  readonly nome: string;
  readonly ativo: boolean;
  readonly preco_venda: number;
  readonly estoque: number;
  readonly imagem: string | null;
  readonly codigo_barras: string | null;
  readonly tem_variantes: boolean;
}

/** A "variante" que a RPC devolve quando `origem === 'variante'`. */
export interface VarianteDoCodigo {
  readonly variant_id: string;
  readonly nome: string;
  readonly valor: string;
  readonly preco: number;
  readonly estoque: number;
  readonly imagem: string | null;
  readonly codigo_barras: string | null;
}

/** A resposta CRUA de `buscar_por_codigo_barras` (migration
 * 20261161000000:378-387) — as MESMAS nove chaves sempre, medidas no
 * contexto da tarefa. Quem chama a RPC é a tela (C3.2); este arquivo só lê
 * o resultado. */
export interface RespostaDoCodigo {
  readonly encontrado: boolean;
  readonly origem: "produto" | "variante" | null;
  readonly codigo: string;
  readonly produto: ProdutoDoCodigo | null;
  readonly variante: VarianteDoCodigo | null;
  readonly preco: number | null;
  readonly estoque: number | null;
  /** NUNCA null na RPC (ela usa `COALESCE(..., '[]'::jsonb)`) — mas o tipo
   * aceita indefinido/opcional de nada: é sempre um array, possivelmente
   * vazio. */
  readonly variacoes: readonly OpcaoDeVariacao[];
}

/** A folha de "qual combinação?" fica pendente entre o bipe do código do
 * MODELO e a escolha do balconista. `produtoId` NÃO está nas nove chaves da
 * RPC dentro de `variacoes[]` — vem de `resposta.produto.id`, guardado aqui
 * porque sem ele `variacao_escolhida` não teria como montar `productId`/
 * `chave` do item (decisão deste arquivo, registrada no relatório da
 * tarefa). */
export interface EscolhaDeVariacaoPendente {
  readonly codigo: string;
  readonly produtoId: string;
  readonly produtoNome: string;
  readonly opcoes: readonly OpcaoDeVariacao[];
}

/** O que a tela precisa do retorno de `registrar_venda_presencial`
 * (migration 20261162000000:498-515) para desenhar o recibo — já traduzido
 * para o vocabulário do cupom, não o jsonb cru da RPC. */
export interface ReciboDaVendaRegistrada {
  readonly orderId: string;
  /** Seis últimos caracteres do id, maiúsculos — mesma regra de
   * `AdminOrdersView.tsx:2028`. */
  readonly numero: string;
  readonly criadoEm: string;
  readonly total: number;
  readonly subtotal: number;
  readonly desconto: number;
  readonly pagamento: FormaDePagamentoDoBalcao;
  readonly cliente: ClienteDaVenda;
  readonly itens: readonly ItemDoCupom[];
  /** `true` quando a chave de idempotência já tinha sido usada e a RPC
   * devolveu o pedido existente em vez de criar outro (duplo toque). A
   * tela mostra o MESMO recibo, sem erro nenhum (pdv-c1.json). */
  readonly jaExistia: boolean;
  /** Só quando `jaExistia`: o que a TELA mostrava e o pedido do banco não tem.
   * Depois de "Não sabemos se a venda foi registrada" as edições valem de novo
   * com a MESMA chave, e o retry devolve o pedido ANTIGO — o caixa espera o
   * valor dele, não o da tela. Ausente = o pedido é o que a tela tinha. */
  readonly divergenciaComATela?: {
    readonly totalDaTela: number;
    readonly unidadesDaTela: number;
    readonly pagamentoDaTela: FormaDePagamentoDoBalcao;
    /** Peças que a TELA tem e a venda gravada não tem (ou tem em menor
     * quantidade). Ausente = nenhuma, ou a venda gravada não trouxe itens para
     * comparar (aí só valem as contagens e o total acima). */
    readonly aMaisNaTela?: readonly PecaDaDiferenca[];
    /** Quanto custam as `aMaisNaTela`, pelo preço da tela e sem desconto — o
     * valor do botão "vender só o que falta". Sai da MESMA conta
     * (`itensQueFaltamNaVendaGravada`) que monta a lista e o cupom novo. */
    readonly valorAMaisNaTela?: number;
    /** Peças que a venda GRAVADA tem a mais do que a tela. Mesma regra. */
    readonly aMenosNaTela?: readonly PecaDaDiferenca[];
  };
  /** `true` depois que a lojista anulou ESTA venda no recibo. É o que libera
   * `cupom_refeito_com_a_tela`: registrar de novo com a venda antiga ainda
   * valendo duplicaria a venda e o dinheiro. Só de sessão (o recibo não vai
   * para o rascunho). */
  readonly anulada?: boolean;
}

/** Uma linha da diferença entre a tela e a venda gravada, em palavras da
 * caixa: o nome e a variação como aparecem no cupom, e quantas peças. */
export interface PecaDaDiferenca {
  readonly nome: string;
  readonly variacao: string | null;
  readonly quantidade: number;
}

/** O desfecho de TELA da última falha do envio — mora no estado da máquina
 * (não em estado local do fechamento) para sobreviver a "Voltar à venda" e
 * voltar ao fechamento sem reabilitar uma chave já queimada (23505) nem
 * apagar o aviso de sessão vencida (42501/PGRST301). É só de sessão: nunca
 * vai ao rascunho em `localStorage`. */
export interface FalhaDoEnvioDaVenda {
  readonly podeTentarDeNovo: boolean;
  readonly precisaEntrarDeNovo: boolean;
}

/** O estado inteiro do caixa — é exatamente isto que o rascunho grava (menos
 * `recibo`/`enviando`/`erro`/`falhaDoEnvio`, que são de SESSÃO — com uma
 * exceção: a incerteza de rede do envio ("pode ter sido gravada") volta como
 * `erro`; ver `serializarRascunho`). */
export interface EstadoDaVenda {
  readonly etapa: EtapaDaVenda;
  readonly itens: readonly ItemDoCupom[];
  readonly cliente: ClienteDaVenda;
  readonly pagamento: FormaDePagamentoDoBalcao | null;
  /** EM REAIS (D4), nunca centavos. */
  readonly desconto: number;
  /** Obrigatório quando `desconto > 0` (D4) — string vazia quando não há
   * desconto ou motivo ainda não digitado. */
  readonly motivoDoDesconto: string;
  /** UMA por cupom (PASSO 7): sobrevive ao rascunho, só muda em
   * `cupom_limpo`. É o que faz um F5 no meio da venda não virar pedido
   * duplicado quando a rede volta. */
  readonly chaveDeIdempotencia: string;
  readonly escolhaDeVariacao: EscolhaDeVariacaoPendente | null;
  /** O último item que ENTROU no cupom (não o último código decodificado —
   * ver o comentário de `deveIgnorarLeitura` sobre a diferença). A tela usa
   * isto para destacar o item recém-lido por ~2s. */
  readonly ultimaEntrada: {
    readonly chave: string;
    readonly codigo: string;
    readonly em: number;
  } | null;
  readonly aviso: AvisoDaVenda | null;
  readonly enviando: boolean;
  readonly erro: string | null;
  readonly falhaDoEnvio: FalhaDoEnvioDaVenda | null;
  /** A DÚVIDA do envio, PEGAJOSA: `true` desde que uma tentativa com a chave
   * deste cupom perdeu a resposta (rede, prazo, queda de conexão) — a venda pode
   * já estar no banco. Só cai por uma resposta DEFINITIVA com a MESMA chave: o
   * recibo (venda registrada ou `ja_existia`) ou uma recusa de negócio, que prova
   * que nada foi gravado (ver `efeitoDaFalhaNaDuvida`). Falha passageira do banco
   * (53300, timeout, sessão…) NÃO a limpa — era assim que a 2ª falha apagava a
   * dúvida da 1ª e a lojista refazia uma venda que existia. É a única parte do
   * envio que vai ao rascunho (como o fato `talvezGravada`). */
  readonly talvezGravada: boolean;
  readonly recibo: ReciboDaVendaRegistrada | null;
}

/**
 * As ações da máquina. Duas delas carregam um dado que, em qualquer outro
 * lugar do arquivo, seria "impuro" (o instante `em`, a chave nova de
 * `cupom_limpo`): a regra desta tarefa é o REDUCER nunca ler
 * `Date.now()`/`crypto`/`localStorage` sozinho — quem chama `despachar`
 * (o hook, no fim do arquivo, ou o teste) é quem fornece esses valores. É
 * o mesmo molde de injeção de `src/lib/chave-do-pedido.ts:107`.
 */
export type AcaoDaVenda =
  /** A resposta CRUA da RPC `buscar_por_codigo_barras` para `codigo`. Quem
   * chama a RPC é a tela (C3.2); este arquivo só decide o que fazer com o
   * resultado. */
  | {
      readonly tipo: "codigo_resolvido";
      readonly codigo: string;
      readonly resposta: RespostaDoCodigo;
      readonly em: number;
      /** Veio da pistola ou do campo Digitar. Ausente/false = câmera, a única
       * origem sujeita a `deveIgnorarLeitura`. */
      readonly deTeclado?: boolean;
    }
  | {
      readonly tipo: "variacao_escolhida";
      readonly opcao: OpcaoDeVariacao;
      readonly em: number;
    }
  | { readonly tipo: "variacao_cancelada" }
  /** A busca manual por nome/SKU (C3.2) desemboca aqui, pelo MESMO caminho
   * de guardas (soma de quantidade, teto de estoque) do bipe. */
  | {
      readonly tipo: "item_adicionado_manualmente";
      readonly item: ItemDoCupom;
      readonly em: number;
    }
  | {
      readonly tipo: "quantidade_alterada";
      readonly chave: string;
      readonly delta: 1 | -1;
    }
  | { readonly tipo: "item_removido"; readonly chave: string }
  /** `novaChave` é gerada por quem despacha (o hook, via `gerarChave`) —
   * não pelo reducer, que tem de continuar puro. Sem este campo o reducer
   * precisaria chamar `crypto.randomUUID()` sozinho, quebrando a garantia
   * de pureza que os testes desta tarefa cobram. */
  | { readonly tipo: "cupom_limpo"; readonly novaChave: string }
  | { readonly tipo: "cliente_definido"; readonly cliente: ClienteDaVenda }
  | {
      readonly tipo: "pagamento_escolhido";
      readonly pagamento: FormaDePagamentoDoBalcao;
    }
  | {
      readonly tipo: "desconto_alterado";
      readonly valor: number;
      readonly motivo: string;
    }
  | { readonly tipo: "etapa_pedida"; readonly etapa: EtapaDaVenda }
  | { readonly tipo: "aviso_limpo" }
  | { readonly tipo: "envio_iniciado" }
  /** `efeito` diz o que esta falha prova sobre a dúvida (ver
   * `efeitoDaFalhaNaDuvida`): quem despacha classifica o ERRO original, e o
   * reducer aplica — assim nenhuma falha pode esquecer de decidir. */
  | {
      readonly tipo: "envio_falhou";
      readonly mensagem: string;
      readonly efeito: EfeitoDaFalhaNaDuvida;
      /** Opcional para compatibilidade com chamadores existentes; padrão `true`. */
      readonly podeTentarDeNovo?: boolean;
      /** Opcional para compatibilidade com chamadores existentes; padrão `false`. */
      readonly precisaEntrarDeNovo?: boolean;
    }
  | {
      readonly tipo: "precos_atualizados";
      readonly chaveDeIdempotencia: string;
      readonly itens: readonly PrecoAtualDaVenda[];
    }
  | {
      readonly tipo: "estoques_atualizados";
      readonly chaveDeIdempotencia: string;
      readonly estoques: ReadonlyMap<string, number>;
      readonly lidoEm: number;
    }
  | {
      readonly tipo: "venda_registrada";
      readonly recibo: ReciboDaVendaRegistrada;
    }
  /** O servidor confirmou a anulação do pedido `orderId`. Só vale se for o
   * pedido do recibo que está na tela: uma resposta atrasada da venda A não
   * pode marcar como anulada a venda B que a caixa registrou depois. Não gira
   * chave nem mexe na tela. */
  | { readonly tipo: "recibo_anulado"; readonly orderId: string }
  /** Depois de uma divergência (`ja_existia` com a tela diferente) E da
   * anulação da venda antiga: volta ao cupom COM os itens, o cliente, a forma
   * de pagamento e o desconto que estavam na tela, e uma chave NOVA — só neste
   * clique. A retentativa de rede nunca passa por aqui: ela segue com a chave
   * de antes. `novaChave` vem de quem despacha (o reducer continua puro). */
  | { readonly tipo: "cupom_refeito_com_a_tela"; readonly novaChave: string }
  /** Depois de uma divergência (`ja_existia` com a tela diferente), SEM anular:
   * a venda gravada continua valendo (pode ser a venda real de outra cliente,
   * feita noutra aba com o mesmo cupom salvo) e volta ao cupom só o que a tela
   * tem A MAIS do que ela (`itensQueFaltamNaVendaGravada`), com chave nova e
   * sem desconto. `novaChave` vem de quem despacha. */
  | {
      readonly tipo: "diferenca_vendida_em_cupom_novo";
      readonly novaChave: string;
    }
  /** O F5: o hook lê o rascunho na montagem e substitui o estado inteiro
   * por este. */
  | { readonly tipo: "rascunho_restaurado"; readonly estado: EstadoDaVenda };

// ============================================================================
// PASSO 7 (parte 1) — A CHAVE DE IDEMPOTÊNCIA nasce aqui, não no clique.
// ============================================================================

/**
 * O que fica em `erro` quando o cupom muda (item tirado ou quantidade
 * alterada). Uma recusa antiga ("Estoque insuficiente") deixa de valer, mas o
 * erro de REDE não: ele quer dizer "a venda pode ter sido gravada", e apagá-lo
 * faz o balcão tratar o cancelamento como "nada foi registrado" e refazer a
 * venda do zero — pedido em dobro e estoque baixado duas vezes. Com a dúvida
 * pegajosa (`talvezGravada`) o aviso que estava na tela vira a frase de rede:
 * o texto da última falha passageira falava só da tentativa dela.
 */
function erroQueSobreviveAoCupom(estado: EstadoDaVenda): string | null {
  if (estado.erro === MENSAGEM_DE_REDE_DA_VENDA) return estado.erro;
  return estado.talvezGravada && estado.erro !== null
    ? MENSAGEM_DE_REDE_DA_VENDA
    : null;
}

/**
 * Estado inicial de um cupom novo. `gerarChave` entra por parâmetro (molde:
 * `src/lib/chave-do-pedido.ts:107`) para o teste poder fixar a chave em vez
 * de depender do gerador de UUID de verdade. O padrão é `gerarUuidV4`, que
 * tem plano B para aparelho sem `crypto.randomUUID` (tablet e navegador
 * antigos de balcão), onde a chamada direta derrubava a abertura do caixa.
 */
export function estadoInicialDaVenda(
  gerarChave: () => string = gerarUuidV4,
): EstadoDaVenda {
  return {
    etapa: "cupom",
    itens: [],
    cliente: { tipo: "sem_cliente" },
    pagamento: null,
    desconto: 0,
    motivoDoDesconto: "",
    chaveDeIdempotencia: gerarChave(),
    escolhaDeVariacao: null,
    ultimaEntrada: null,
    aviso: null,
    enviando: false,
    erro: null,
    falhaDoEnvio: null,
    talvezGravada: false,
    recibo: null,
  };
}

// ============================================================================
// A chave do item no cupom — um único lugar monta a string, para C3.1 e a
// tela de C3.2 (que também precisa montar `ItemDoCupom` na busca manual)
// nunca divergirem do formato. Mora em ./chave-do-item-do-cupom (a busca do
// PDV também serve à troca da devolução); daqui segue exportada para quem já
// a importava deste hook.
// ============================================================================

export { chaveDoItemDoCupom };

// ============================================================================
// PASSO 4 — O ESTOQUE EFETIVO (armadilha medida na revisão de C1.2)
// ============================================================================

/**
 * Quando `origem === 'produto'` e o produto TEM variações, a RPC devolve em
 * `estoque` o `p.estoque` da LINHA DO PRODUTO — que não é a soma das
 * variações (a coluna só existe para produto sem variação; para produto com
 * variação ela fica desatualizada por desenho, ninguém mais escreve nela).
 * Decidir "esgotado" por esse número aceitaria vender uma combinação sem
 * estoque nenhum, ou recusaria uma venda que tinha estoque nas combinações.
 * A regra espelha `mapProductFromDB` (src/lib/mappers.ts:97-106), que soma
 * `stock_increment` das variantes ativas em vez de usar a coluna do
 * produto.
 */
export function estoqueEfetivo(resposta: RespostaDoCodigo): number {
  if (!resposta.encontrado) return 0;
  if (resposta.origem === "variante") return resposta.estoque ?? 0;
  if (resposta.origem === "produto" && resposta.variacoes.length > 0) {
    return resposta.variacoes.reduce((soma, opcao) => soma + opcao.estoque, 0);
  }
  return resposta.estoque ?? 0;
}

// ============================================================================
// PASSO 3 — A GUARDA DA LEITURA REPETIDA
// ============================================================================

/**
 * `useLeitorDeCodigo` (C2) ignora o MESMO código decodificado PELA CÂMERA
 * duas vezes dentro de `JANELA_DE_REPETICAO_MS` (pistola e campo Digitar não
 * têm esse debounce, e esta guarda também não vale para eles: a ação chega
 * com `deTeclado`). Para a câmera, essa janela conta da
 * DECODIFICAÇÃO, e entre `aoLer` e este código chegar aqui como
 * `codigo_resolvido` há uma ida ao servidor (`buscar_por_codigo_barras`).
 * Duas leituras separadas por 1,6s (fora da janela do leitor) podem ter as
 * respostas voltando fora de ordem, ou uma resposta lenta pode chegar bem
 * depois de o item já ter entrado no cupom por outro caminho (busca
 * manual, por exemplo). Por isso esta guarda é sobre um fato DIFERENTE:
 * o código JÁ APLICADO ao cupom (`estado.ultimaEntrada`), não o código
 * decodificado pela câmera/teclado. Reaproveita a MESMA constante do
 * leitor (não redefine `1500`) porque o balconista espera o mesmo
 * comportamento nas duas pontas.
 */
export function deveIgnorarLeitura(
  estado: EstadoDaVenda,
  codigo: string,
  agora: number,
): boolean {
  const ultima = estado.ultimaEntrada;
  if (!ultima) return false;
  return ultima.codigo === codigo && agora - ultima.em < JANELA_DE_REPETICAO_MS;
}

// ============================================================================
// PASSO 5 — GUARDAS DE ETAPA E OS DERIVADOS PUROS (para não haver duas contas)
// ============================================================================

/** Não se vai para `fechamento` com o cupom vazio, nem para `recibo` sem
 * `recibo` preenchido. As demais etapas (`cupom`, `escolha_de_variacao`,
 * `cliente`) são sempre alcançáveis por navegação explícita.
 *
 * Achado ANTES DE CRESCER da rodada de correção: depois de `venda_registrada`
 * nada impedia `etapa_pedida` de tirar o estado de `recibo` de volta para
 * `cupom` com o cupom (itens, cliente, pagamento) INTACTO e a MESMA
 * `chaveDeIdempotencia` já consumida — o balconista monta uma venda NOVA
 * sobre uma chave velha, a RPC (migration 20261162000000, ramo de
 * idempotência) enxerga "duplo toque" e devolve o PEDIDO ANTIGO sem erro
 * nenhum: a segunda venda não nasce, o estoque não é debitado, mas o
 * dinheiro já entrou na gaveta. A ÚNICA saída da camada de recibo passa a
 * ser `cupom_limpo` (que gira a chave e não passa por `podeIrPara`) — nunca
 * `etapa_pedida`, que é o caminho que um Voltar/popstate tomaria. */
export function podeIrPara(
  estado: EstadoDaVenda,
  etapa: EtapaDaVenda,
): boolean {
  if (
    estado.etapa === "recibo" &&
    estado.recibo !== null &&
    etapa !== "recibo"
  ) {
    return false;
  }
  if (etapa === "fechamento") return estado.itens.length > 0;
  if (etapa === "recibo") return estado.recibo !== null;
  return true;
}

/** Soma em CENTAVOS inteiros: 3 × 19,90 em ponto flutuante dá 59,699999…, e a
 * tela mostrava R$ 59,70 mas recusava um desconto de R$ 59,70 como "maior
 * que o subtotal". */
export function subtotalDaVenda(itens: readonly ItemDoCupom[]): number {
  const centavos = itens.reduce(
    (soma, item) => soma + Math.round(item.preco * 100) * item.quantidade,
    0,
  );
  return centavos / 100;
}

/** `subtotal - desconto`, nunca negativo — o clamp é só de exibição; quem
 * RECUSA desconto maior que o subtotal é `vendaPodeSerRegistrada` (e,
 * atrás dela, a RPC). */
export function totalDaVenda(estado: EstadoDaVenda): number {
  return (
    Math.max(
      0,
      Math.round(subtotalDaVenda(estado.itens) * 100) -
        Math.round(estado.desconto * 100),
    ) / 100
  );
}

/** Soma a quantidade por item do cupom (mesma `chave`), na ordem em que cada
 * item apareceu primeiro; o item guardado é o da primeira linha. */
function somarPorChave(
  itens: readonly ItemDoCupom[],
): Map<string, { item: ItemDoCupom; quantidade: number }> {
  const mapa = new Map<string, { item: ItemDoCupom; quantidade: number }>();
  for (const item of itens) {
    const atual = mapa.get(item.chave);
    mapa.set(item.chave, {
      item: atual?.item ?? item,
      quantidade: (atual?.quantidade ?? 0) + item.quantidade,
    });
  }
  return mapa;
}

/** O que a TELA tem a mais do que a venda gravada, como itens de cupom prontos
 * para uma venda nova: por item (mesma `chave`), quantidade = tela − gravada,
 * só o que sobra (> 0). Preço, estoque e imagem são os da tela.
 *
 * Venda gravada SEM itens = não dá para saber o que já saiu: devolve VAZIO, e
 * nunca a tela inteira — vender a tela toda de novo duplicaria a venda que o
 * banco já tem. É a MESMA regra de `pecasQueDiferem` (a lista do aviso sai
 * desta função), para o texto e o botão nunca discordarem. */
export function itensQueFaltamNaVendaGravada(
  telaItens: readonly ItemDoCupom[],
  reciboItens: readonly ItemDoCupom[],
): ItemDoCupom[] {
  if (reciboItens.length === 0) return [];
  const gravados = somarPorChave(reciboItens);
  return [...somarPorChave(telaItens).entries()].flatMap(
    ([chave, { item, quantidade }]) => {
      const falta = quantidade - (gravados.get(chave)?.quantidade ?? 0);
      return falta > 0 ? [{ ...item, quantidade: falta }] : [];
    },
  );
}

/** Quais peças diferem entre a tela e a venda gravada, por item do cupom
 * (mesma `chave`). Venda gravada SEM itens = nada para comparar: devolve vazio
 * (a caixa fica só com as contagens e o total, em vez de uma lista que diria
 * "tudo a mais" por falta de dado). As peças a mais NA TELA saem de
 * `itensQueFaltamNaVendaGravada` — a mesma conta do cupom novo. */
function pecasQueDiferem(
  tela: readonly ItemDoCupom[],
  gravados: readonly ItemDoCupom[],
): {
  readonly aMais: readonly PecaDaDiferenca[];
  readonly aMenos: readonly PecaDaDiferenca[];
  readonly valorAMais: number;
} {
  if (gravados.length === 0) return { aMais: [], aMenos: [], valorAMais: 0 };
  const faltam = itensQueFaltamNaVendaGravada(tela, gravados);
  const daTela = somarPorChave(tela);
  const aMenos = [...somarPorChave(gravados).entries()].flatMap(
    ([chave, { item, quantidade }]) => {
      const diferenca = quantidade - (daTela.get(chave)?.quantidade ?? 0);
      return diferenca > 0
        ? [{ nome: item.nome, variacao: item.variacao, quantidade: diferenca }]
        : [];
    },
  );
  return {
    aMais: faltam.map((i) => ({
      nome: i.nome,
      variacao: i.variacao,
      quantidade: i.quantidade,
    })),
    aMenos,
    valorAMais: subtotalDaVenda(faltam),
  };
}

/** Compara o pedido que o banco já tinha (`ja_existia`) com a tela: itens
 * (produto, variação e quantidade), total e forma de pagamento. Cupom vazio ou
 * sem pagamento = nada na tela para comparar. */
function divergenciaDoPedidoJaGravado(
  tela: EstadoDaVenda,
  recibo: ReciboDaVendaRegistrada,
): ReciboDaVendaRegistrada["divergenciaComATela"] {
  if (!tela.pagamento || tela.itens.length === 0) return undefined;
  const itensDe = (itens: readonly ItemDoCupom[]) =>
    itens
      .map((i) => `${i.chave}x${i.quantidade}`)
      .sort()
      .join("|");
  const totalDaTela = totalDaVenda(tela);
  if (
    itensDe(tela.itens) === itensDe(recibo.itens) &&
    Math.round(totalDaTela * 100) === Math.round(recibo.total * 100) &&
    tela.pagamento === recibo.pagamento
  ) {
    return undefined;
  }
  const { aMais, aMenos, valorAMais } = pecasQueDiferem(
    tela.itens,
    recibo.itens,
  );
  return {
    totalDaTela,
    unidadesDaTela: tela.itens.reduce((n, i) => n + i.quantidade, 0),
    pagamentoDaTela: tela.pagamento,
    ...(aMais.length > 0
      ? { aMaisNaTela: aMais, valorAMaisNaTela: valorAMais }
      : {}),
    ...(aMenos.length > 0 ? { aMenosNaTela: aMenos } : {}),
  };
}

/**
 * Repete, em português e ANTES da rede, as recusas que
 * `registrar_venda_presencial` daria (migration 20261162000000). Não é
 * duplicar a regra de dinheiro: o servidor continua sendo quem decide de
 * verdade — isto só evita a viagem de ida e volta para um erro que a tela
 * já sabia de antemão. Ordem e mensagens espelham a ordem em que a RPC
 * verifica (:262-360).
 */
export function vendaPodeSerRegistrada(
  estado: EstadoDaVenda,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  if (estado.recibo !== null) {
    // Achado ANTES DE CRESCER (mesma causa de `podeIrPara`, cinturão e
    // suspensório): mesmo que algum caminho consiga tirar a etapa de
    // "recibo" sem passar por `cupom_limpo`, o botão de registrar não pode
    // reenviar um cupom cuja `chaveDeIdempotencia` já foi consumida por
    // ESTA venda.
    return {
      ok: false,
      motivo:
        "Esta venda já foi registrada — limpe o cupom para começar outra.",
    };
  }
  if (estado.pagamento === null) {
    // Ainda não escolheu: nada foi tentado, então nada é "inválido". A frase do
    // banco (migration 20261162000000:264, "Forma de pagamento inválida para
    // venda no balcão.") só vale para um valor fora da lista e chega pela
    // recusa do servidor, não daqui.
    return { ok: false, motivo: "Escolha a forma de pagamento." };
  }
  if (estado.itens.length === 0) {
    // migration 20261162000000:268
    return { ok: false, motivo: "A venda precisa de pelo menos um item." };
  }
  if (estado.desconto < 0) {
    // migration 20261162000000:280
    return { ok: false, motivo: "O desconto não pode ser negativo." };
  }
  if (estado.desconto > 0 && !nomeTemConteudoVisivel(estado.motivoDoDesconto)) {
    // migration 20261162000000:286. `trim()` não tira U+200B & cia.: um motivo
    // só de caracteres invisíveis é motivo em branco para quem lê o relatório.
    return { ok: false, motivo: "Informe o motivo do desconto." };
  }
  for (const item of estado.itens) {
    // migration 20261162000000:347 — só recusa quando há número de estoque
    // conhecido; nunca inventa limite quando o estoque é desconhecido.
    if (
      typeof item.estoque === "number" &&
      Number.isFinite(item.estoque) &&
      item.quantidade > item.estoque
    ) {
      const nome = item.nome.trim() || "Um item";
      const rotulo = item.variacao ? `${nome} (${item.variacao})` : nome;
      return {
        ok: false,
        motivo:
          item.estoque <= 0
            ? `${rotulo} está sem estoque. Volte à venda para remover o item.`
            : `Estoque insuficiente para ${rotulo} (disponível: ${item.estoque}, na venda: ${item.quantidade}). Volte à venda para ajustar.`,
      };
    }
  }
  if (
    Math.round(estado.desconto * 100) >
    Math.round(subtotalDaVenda(estado.itens) * 100)
  ) {
    // migration 20261162000000:360
    return {
      ok: false,
      motivo: "O desconto não pode ser maior que o subtotal da venda.",
    };
  }
  return { ok: true };
}

// ============================================================================
// PASSO 2 — O REDUCER PURO
// ============================================================================

/**
 * Insere/soma `item` no cupom. Ler o MESMO item (mesma `chave`) de novo
 * SOMA quantidade — é o fluxo de caixa de mercado: três bipes do mesmo
 * produto são três unidades. O teto é sempre o estoque MAIS RECENTE que
 * chegou (`item.estoque`), porque o estoque pode ter mudado entre dois
 * bipes do mesmo código — usar o estoque do item já guardado no cupom
 * aceitaria uma soma que o servidor recusaria. "Mais recente" vale para o
 * bipe (leitura nova do servidor); o item que vem da lista da aba Buscar passa
 * antes por `itemComEstoqueSeguro`, porque a lista pode estar velha.
 */
function entrarItemNoCupom(
  estado: EstadoDaVenda,
  item: ItemDoCupom,
  codigoQueEntrou: string | null,
  em: number,
): EstadoDaVenda {
  const existente = estado.itens.find((i) => i.chave === item.chave);
  const quantidadeFinal = (existente?.quantidade ?? 0) + item.quantidade;

  if (quantidadeFinal > item.estoque) {
    // Não muda quantidade nenhuma: o bipe "estourou" o estoque vira aviso,
    // não uma soma parcial silenciosa. O estoque do item que JÁ está no
    // cupom, porém, é atualizado para o número recém-chegado do servidor —
    // é ele o teto do próximo "+" (ressalva da revisão r3).
    const itens = existente
      ? estado.itens.map((i) =>
          i.chave === item.chave
            ? {
                ...i,
                estoque: item.estoque,
                ...(item.estoqueLidoEm === undefined
                  ? {}
                  : { estoqueLidoEm: item.estoqueLidoEm }),
              }
            : i,
        )
      : estado.itens;
    const aviso: AvisoDaVenda =
      existente && item.estoque > 0
        ? {
            tipo: "esgotado",
            nome: item.nome,
            estoque: item.estoque,
            naVenda: existente.quantidade,
          }
        : { tipo: "esgotado", nome: item.nome };
    return { ...estado, itens, aviso };
  }

  const itemAtualizado: ItemDoCupom = { ...item, quantidade: quantidadeFinal };
  const itens = existente
    ? estado.itens.map((i) => (i.chave === item.chave ? itemAtualizado : i))
    : [...estado.itens, itemAtualizado];

  return {
    ...estado,
    itens,
    aviso: null,
    erro: erroQueSobreviveAoCupom(estado),
    falhaDoEnvio: null,
    ultimaEntrada: codigoQueEntrou
      ? { chave: item.chave, codigo: codigoQueEntrou, em }
      : estado.ultimaEntrada,
  };
}

function mesmoCliente(a: ClienteDaVenda, b: ClienteDaVenda): boolean {
  if (a.tipo !== b.tipo) return false;
  if (a.tipo === "sem_cliente") return true;
  if (a.tipo === "cadastrado" && b.tipo === "cadastrado") {
    return (
      a.userId === b.userId && a.nome === b.nome && a.whatsapp === b.whatsapp
    );
  }
  if (a.tipo === "avulso" && b.tipo === "avulso") {
    return a.nome === b.nome && a.whatsapp === b.whatsapp;
  }
  return false;
}

/** Item vindo da LISTA da aba Buscar: se a mesma peça já está no cupom, quem
 * decide o teto é a IDADE das duas leituras (`estoqueLidoEm`).
 *
 *  · A lista foi lida DEPOIS do estoque que o cupom guarda → ela é a leitura
 *    mais recente que existe, e SUBSTITUI o teto, para cima ou para baixo (o
 *    estoque pode ter sido reposto em outro aparelho; o bipe já se comportava
 *    assim).
 *  · Lida antes, no mesmo instante ou sem instante conhecido (de um dos lados)
 *    → pode ser uma lista velha esquecida na tela: vale o MENOR dos dois, e o
 *    instante do item no cupom fica como estava.
 *
 * Sem a peça no cupom, o item segue como veio. */
function itemComEstoqueSeguro(
  estado: EstadoDaVenda,
  item: ItemDoCupom,
): ItemDoCupom {
  const existente = estado.itens.find((i) => i.chave === item.chave);
  if (!existente) return item;
  if (
    item.estoqueLidoEm !== undefined &&
    existente.estoqueLidoEm !== undefined &&
    item.estoqueLidoEm > existente.estoqueLidoEm
  ) {
    return item;
  }
  const { estoqueLidoEm: _daLista, ...semInstante } = item;
  return {
    ...semInstante,
    estoque: Math.min(existente.estoque, item.estoque),
    ...(existente.estoqueLidoEm === undefined
      ? {}
      : { estoqueLidoEm: existente.estoqueLidoEm }),
  };
}

/** O que muda o conteúdo da venda. Com o envio pendente o cupom já foi
 * copiado para a requisição: aceitar mais uma edição agora mostraria R$ 40
 * na tela enquanto o servidor grava R$ 20, e a confirmação apagaria a
 * edição junto com o rascunho. */
const EDICOES_DO_CUPOM = new Set<AcaoDaVenda["tipo"]>([
  "codigo_resolvido",
  "variacao_escolhida",
  "item_adicionado_manualmente",
  "quantidade_alterada",
  "item_removido",
  "cliente_definido",
  "pagamento_escolhido",
  "desconto_alterado",
]);

export function reducerDaVenda(
  estado: EstadoDaVenda,
  acao: AcaoDaVenda,
): EstadoDaVenda {
  if (estado.enviando && EDICOES_DO_CUPOM.has(acao.tipo)) return estado;
  switch (acao.tipo) {
    case "codigo_resolvido": {
      // A resposta do bipe vem de uma ida ao servidor sem prazo: se chega
      // depois que a balconista saiu do cupom (cliente, fechamento, recibo)
      // ou já está numa escolha de variação, ela não puxa a tela de volta
      // nem troca a escolha pendente. Só a etapa "cupom" aceita bipe.
      if (estado.etapa !== "cupom") return estado;

      // A guarda da leitura repetida vem PRIMEIRO: nenhum dos cinco
      // desfechos abaixo (nem "não cadastrado", nem "esgotado") deveria
      // reaparecer numa leitura que a máquina já processou há menos de
      // 1,5s (o defeito clássico é o mesmo aviso piscando duas vezes por
      // causa de duas respostas da mesma leitura chegando fora de ordem).
      // Só a câmera: cada bipe da pistola (ou código digitado) é um disparo
      // deliberado e gera UMA resposta, então duas peças iguais seguidas
      // são 2 unidades.
      if (!acao.deTeclado && deveIgnorarLeitura(estado, acao.codigo, acao.em)) {
        return {
          ...estado,
          aviso: { tipo: "ignorado_repetido", codigo: acao.codigo },
        };
      }

      const resposta = acao.resposta;

      // (1) não cadastrado.
      if (!resposta.encontrado) {
        return {
          ...estado,
          aviso: { tipo: "nao_cadastrado", codigo: acao.codigo },
        };
      }

      // (2) produto inativo — "inativo" é um terceiro caso, diferente de
      // "não cadastrado" e de "esgotado" (a RPC devolve o produto mesmo
      // inativo, de propósito, para a tela distinguir os três).
      if (resposta.produto?.ativo === false) {
        return {
          ...estado,
          aviso: { tipo: "inativo", nome: resposta.produto.nome },
        };
      }

      // (3)+(4) juntos para o caso de MODELO com variações: o critério de
      // aceite exige as DUAS coisas — "abre a folha quando há variações" E
      // "o esgotado, aqui, é decidido pela SOMA de variacoes[].estoque,
      // nunca por resposta.estoque" (PASSO 4). Se a folha abrisse sempre
      // que há variações, sem olhar a soma, a segunda regra nunca teria
      // efeito nenhum (toda combinação zerada abriria uma folha vazia em
      // vez de avisar "esgotado" — pior para o balconista, que teria de
      // clicar em cada opção para descobrir que nenhuma tem estoque). Por
      // isso a soma é calculada ANTES de decidir abrir a folha: só abre
      // quando SOBRA alguma combinação de verdade.
      if (resposta.origem === "produto" && resposta.variacoes.length > 0) {
        const somaDasVariacoes = estoqueEfetivo(resposta);
        if (somaDasVariacoes === 0) {
          return {
            ...estado,
            aviso: { tipo: "esgotado", nome: resposta.produto?.nome ?? "" },
          };
        }
        return {
          ...estado,
          etapa: "escolha_de_variacao",
          escolhaDeVariacao: {
            codigo: acao.codigo,
            produtoId: resposta.produto?.id ?? "",
            produtoNome: resposta.produto?.nome ?? "",
            opcoes: resposta.variacoes,
          },
          aviso: null,
        };
      }

      // (4) os outros dois casos (origem 'variante', ou 'produto' sem
      // variação): esgotado é `resposta.estoque` puro — é exatamente o que
      // `estoqueEfetivo` devolve aqui (PASSO 4).
      const estoque = estoqueEfetivo(resposta);
      if (estoque === 0) {
        return {
          ...estado,
          aviso: { tipo: "esgotado", nome: resposta.produto?.nome ?? "" },
        };
      }

      // (5) entra no cupom — `origem === 'variante'` ou produto sem
      // variação. `resposta.preco` já é o preço certo nos dois casos (a
      // RPC resolve `COALESCE(price_override, preco_venda)` para
      // variante, e `preco_venda` puro para produto sem variação).
      const item: ItemDoCupom = {
        chave: chaveDoItemDoCupom(
          resposta.produto?.id ?? "",
          resposta.origem === "variante"
            ? (resposta.variante?.variant_id ?? null)
            : null,
        ),
        productId: resposta.produto?.id ?? "",
        variantId:
          resposta.origem === "variante"
            ? (resposta.variante?.variant_id ?? null)
            : null,
        nome: resposta.produto?.nome ?? "",
        variacao:
          resposta.origem === "variante" && resposta.variante
            ? `${resposta.variante.nome} ${resposta.variante.valor}`.trim()
            : null,
        preco: resposta.preco ?? 0,
        quantidade: 1,
        estoque,
        estoqueLidoEm: acao.em,
        imagem:
          (resposta.origem === "variante"
            ? resposta.variante?.imagem
            : resposta.produto?.imagem) ?? "",
      };
      return entrarItemNoCupom(estado, item, acao.codigo, acao.em);
    }

    case "variacao_escolhida": {
      const pendente = estado.escolhaDeVariacao;
      if (!pendente) return estado; // nada pendente: pedido inválido, ignora.

      const opcao = acao.opcao;
      if (opcao.estoque <= 0) {
        // A folha continua aberta: uma combinação esgotada não fecha a
        // escolha, só recusa ESSA opção — outra pode ter estoque.
        return {
          ...estado,
          aviso: { tipo: "esgotado", nome: pendente.produtoNome },
        };
      }

      const item: ItemDoCupom = {
        chave: chaveDoItemDoCupom(pendente.produtoId, opcao.variant_id),
        productId: pendente.produtoId,
        variantId: opcao.variant_id,
        nome: pendente.produtoNome,
        variacao: `${opcao.nome} ${opcao.valor}`.trim(),
        preco: opcao.preco,
        quantidade: 1,
        estoque: opcao.estoque,
        // Lido quando a folha abriu, um pouco antes da escolha: dizer "agora" só
        // pode errar para o lado seguro (uma lista lida no meio passa a valer
        // como mais antiga e não sobe o teto).
        estoqueLidoEm: acao.em,
        imagem: opcao.imagem ?? "",
      };
      return entrarItemNoCupom(
        { ...estado, escolhaDeVariacao: null, etapa: "cupom" },
        item,
        pendente.codigo,
        acao.em,
      );
    }

    case "variacao_cancelada":
      return { ...estado, etapa: "cupom", escolhaDeVariacao: null };

    case "item_adicionado_manualmente":
      // Mesmo caminho de guardas do bipe (soma de quantidade, teto de
      // estoque) — só não tem um "código" de leitor físico por trás, então
      // não atualiza `ultimaEntrada` por um código de barras (não existe
      // um aqui): usa a própria chave do item, que nunca colide com um
      // código de barras real.
      //
      // O estoque que chega aqui vem da LISTA da aba Buscar, lida uma vez e
      // deixada na tela: pode ser mais velho que o do item que o bipe já pôs
      // no cupom (outro aparelho vendeu no meio). Diferente do bipe (leitura
      // nova do servidor), então não substitui: vale o MENOR dos dois, que é
      // o teto seguro. Peça que ainda não está no cupom entra como veio.
      return entrarItemNoCupom(
        estado,
        itemComEstoqueSeguro(estado, acao.item),
        acao.item.chave,
        acao.em,
      );

    case "quantidade_alterada": {
      const item = estado.itens.find((i) => i.chave === acao.chave);
      if (!item) return estado;

      if (acao.delta === -1 && item.quantidade <= 1) {
        // `-1` em quantidade 1 REMOVE — é o que a mão espera no balcão.
        // `aviso: null` (achado ANOTADO da rodada de correção): se o
        // balconista tinha acabado de estourar o teto do estoque, a tarja
        // "esgotado" não pode continuar acesa depois que o item saiu do
        // cupom — só `entrarItemNoCupom` (que ACRESCENTA) zerava o aviso;
        // os caminhos que TIRAM item também precisam.
        //
        // `ultimaEntrada` (achado ANOTADO): zera SÓ quando é a entrada do
        // item que está saindo. Sem isto, `deveIgnorarLeitura` continuava
        // vendo o código do item removido como "acabado de entrar" pelos
        // próximos 1,5s — rebipar na hora (o operador corrigindo um engano)
        // virava "ignorado_repetido" com o item já fora do cupom, uma
        // mensagem que afirma o oposto do que a tela mostra.
        return {
          ...estado,
          itens: estado.itens.filter((i) => i.chave !== acao.chave),
          aviso: null,
          // O cupom mudou de verdade: o erro da recusa antiga não vale mais.
          erro: erroQueSobreviveAoCupom(estado),
          falhaDoEnvio: null,
          ultimaEntrada:
            estado.ultimaEntrada?.chave === acao.chave
              ? null
              : estado.ultimaEntrada,
        };
      }

      const novaQuantidade = item.quantidade + acao.delta;
      if (acao.delta > 0 && novaQuantidade > item.estoque) {
        return {
          ...estado,
          aviso:
            item.estoque > 0
              ? {
                  tipo: "esgotado",
                  nome: item.nome,
                  estoque: item.estoque,
                  naVenda: item.quantidade,
                }
              : { tipo: "esgotado", nome: item.nome },
        };
      }

      return {
        ...estado,
        itens: estado.itens.map((i) =>
          i.chave === acao.chave ? { ...i, quantidade: novaQuantidade } : i,
        ),
        aviso: null,
        erro: erroQueSobreviveAoCupom(estado),
        falhaDoEnvio: null,
      };
    }

    case "item_removido":
      // Mesmo motivo do `-1` acima: tirar item tem de limpar um aviso de
      // estoque que não faz mais sentido depois que a folga voltou, e
      // liberar a `ultimaEntrada` do item removido da janela de 1,5s de
      // `deveIgnorarLeitura` (achado ANOTADO). Chave ausente é no-op.
      if (!estado.itens.some((i) => i.chave === acao.chave)) return estado;
      return {
        ...estado,
        itens: estado.itens.filter((i) => i.chave !== acao.chave),
        aviso: null,
        erro: erroQueSobreviveAoCupom(estado),
        falhaDoEnvio: null,
        ultimaEntrada:
          estado.ultimaEntrada?.chave === acao.chave
            ? null
            : estado.ultimaEntrada,
      };

    case "cupom_limpo":
      // Venda nova de verdade: cliente, pagamento e desconto voltam ao
      // ponto de partida, e a chave de idempotência GIRA — reaproveitar a
      // chave da venda anterior faria a próxima venda ser tratada como
      // reenvio da que já foi registrada.
      return {
        ...estado,
        etapa: "cupom",
        itens: [],
        cliente: { tipo: "sem_cliente" },
        pagamento: null,
        desconto: 0,
        motivoDoDesconto: "",
        chaveDeIdempotencia: acao.novaChave,
        escolhaDeVariacao: null,
        ultimaEntrada: null,
        aviso: null,
        recibo: null,
        erro: null,
        falhaDoEnvio: null,
        // A chave gira: a dúvida era da chave velha.
        talvezGravada: false,
        // Achado ANOTADO: era o único campo de sessão que sobrevivia à
        // limpeza do cupom — se a RPC de um envio anterior ficasse pendurada
        // (rede caindo, o mesmo cenário que justifica a idempotência) e o
        // balconista desistisse com "limpar cupom", `enviando` continuava
        // `true` no cupom novo, e um botão desabilitado por
        // `estado.enviando` ficava morto até um reload.
        enviando: false,
      };

    case "cliente_definido":
      if (mesmoCliente(estado.cliente, acao.cliente)) return estado;
      return {
        ...estado,
        cliente: acao.cliente,
        erro: erroQueSobreviveAoCupom(estado),
        falhaDoEnvio: null,
      };

    case "pagamento_escolhido":
      return {
        ...estado,
        pagamento: acao.pagamento,
        falhaDoEnvio:
          acao.pagamento !== estado.pagamento ? null : estado.falhaDoEnvio,
      };

    case "desconto_alterado": {
      const valorMudou =
        Math.round(acao.valor * 100) !== Math.round(estado.desconto * 100);
      const motivoMudou = acao.motivo !== estado.motivoDoDesconto;
      return {
        ...estado,
        desconto: acao.valor,
        motivoDoDesconto: acao.motivo,
        falhaDoEnvio: valorMudou || motivoMudou ? null : estado.falhaDoEnvio,
      };
    }

    case "etapa_pedida":
      // Pedido inválido devolve o estado como está, sem erro: a tela não
      // deveria ter oferecido o botão que levou a isto.
      return podeIrPara(estado, acao.etapa)
        ? { ...estado, etapa: acao.etapa }
        : estado;

    case "aviso_limpo":
      return { ...estado, aviso: null };

    case "precos_atualizados": {
      // Só a resposta da venda em andamento pode rever seus preços. Não limpa
      // o cupom nem gira a chave: esta recusa não gravou venda nenhuma.
      if (
        acao.chaveDeIdempotencia !== estado.chaveDeIdempotencia ||
        estado.recibo
      )
        return estado;
      const precos = new Map(
        acao.itens.map((i) => [
          chaveDoItemDoCupom(i.product_id, i.variant_id),
          i.price,
        ]),
      );
      if (!estado.itens.every((i) => precos.has(i.chave))) return estado;
      return {
        ...estado,
        itens: estado.itens.map((i) => ({ ...i, preco: precos.get(i.chave)! })),
      };
    }

    case "estoques_atualizados": {
      if (
        acao.chaveDeIdempotencia !== estado.chaveDeIdempotencia ||
        estado.recibo
      )
        return estado;
      return {
        ...estado,
        itens: estado.itens.map((item) => {
          const estoque = acao.estoques.get(item.chave);
          if (estoque === undefined || (item.estoqueLidoEm ?? 0) > acao.lidoEm)
            return item;
          return { ...item, estoque, estoqueLidoEm: acao.lidoEm };
        }),
      };
    }

    case "envio_iniciado":
      return { ...estado, enviando: true, erro: null, falhaDoEnvio: null };

    case "envio_falhou":
      return {
        ...estado,
        enviando: false,
        erro: acao.mensagem,
        falhaDoEnvio: {
          podeTentarDeNovo: acao.podeTentarDeNovo ?? true,
          precisaEntrarDeNovo: acao.precisaEntrarDeNovo ?? false,
        },
        // `mantem` é o caso que importa: a falha passageira NÃO apaga a dúvida
        // deixada por uma resposta perdida antes, com a mesma chave.
        talvezGravada:
          acao.efeito === "abre"
            ? true
            : acao.efeito === "fecha"
              ? false
              : estado.talvezGravada,
      };

    case "venda_registrada":
      return {
        ...estado,
        enviando: false,
        erro: null,
        falhaDoEnvio: null,
        // O recibo É a resposta definitiva: a venda existe e está na tela.
        talvezGravada: false,
        recibo: acao.recibo.jaExistia
          ? {
              ...acao.recibo,
              divergenciaComATela: divergenciaDoPedidoJaGravado(
                estado,
                acao.recibo,
              ),
            }
          : acao.recibo,
        etapa: "recibo",
      };

    case "recibo_anulado":
      if (
        !estado.recibo ||
        estado.recibo.orderId !== acao.orderId ||
        estado.recibo.anulada
      ) {
        return estado;
      }
      return { ...estado, recibo: { ...estado.recibo, anulada: true } };

    case "cupom_refeito_com_a_tela": {
      // Três fatos, todos exigidos: o recibo é de uma venda que DIVERGIU da
      // tela, essa venda já foi ANULADA (senão a nova venda somaria à antiga) e
      // a tela ainda tem itens. Fora disso nada acontece — inclusive no segundo
      // toque de um duplo clique (o primeiro já tirou o recibo).
      const recibo = estado.recibo;
      if (
        estado.etapa !== "recibo" ||
        !recibo?.anulada ||
        !recibo.divergenciaComATela ||
        estado.itens.length === 0
      ) {
        return estado;
      }
      return {
        ...estado,
        etapa: "cupom",
        chaveDeIdempotencia: acao.novaChave,
        escolhaDeVariacao: null,
        ultimaEntrada: null,
        aviso: null,
        recibo: null,
        erro: null,
        falhaDoEnvio: null,
        talvezGravada: false,
        enviando: false,
      };
    }

    case "diferenca_vendida_em_cupom_novo": {
      // A venda gravada CONTINUA valendo: ela pode ser a venda real de outra
      // cliente (o cupom salvo é da lojista, não da aba, e a chave só gira ao
      // limpar). Todas as guardas são exigidas: recibo de um `ja_existia` que
      // divergiu da tela, venda NÃO anulada (anulada, o caminho é refazer com a
      // tela inteira) e alguma peça a mais na tela. Fora disso nada acontece —
      // inclusive no segundo toque (o primeiro já tirou o recibo).
      const recibo = estado.recibo;
      if (
        estado.etapa !== "recibo" ||
        !recibo?.jaExistia ||
        !recibo.divergenciaComATela ||
        recibo.anulada
      ) {
        return estado;
      }
      const faltam = itensQueFaltamNaVendaGravada(estado.itens, recibo.itens);
      if (faltam.length === 0) return estado;
      // Cliente e pagamento ficam (é a mesma pessoa no balcão); o desconto e o
      // motivo eram da conta inteira da tela e não se aplicam à sobra.
      return {
        ...estado,
        etapa: "cupom",
        itens: faltam,
        desconto: 0,
        motivoDoDesconto: "",
        chaveDeIdempotencia: acao.novaChave,
        escolhaDeVariacao: null,
        ultimaEntrada: null,
        aviso: null,
        recibo: null,
        erro: null,
        falhaDoEnvio: null,
        talvezGravada: false,
        enviando: false,
      };
    }

    case "rascunho_restaurado":
      return acao.estado;

    default: {
      // Exaustividade: se um novo `tipo` for adicionado ao union sem um
      // `case` aqui, o TypeScript recusa o build nesta linha.
      const _exaustivo: never = acao;
      return _exaustivo;
    }
  }
}

// ============================================================================
// PASSO 6 — O RASCUNHO
// ============================================================================

/** Mesma família de `admin_banner_form_draft` (src/lib/localStoragePurgeWhitelist.ts). */
export const CHAVE_DO_RASCUNHO_DA_VENDA = "admin_pdv_venda_draft";

type EstadoPersistidoNoRascunho = Omit<
  EstadoDaVenda,
  "recibo" | "enviando" | "erro" | "falhaDoEnvio" | "talvezGravada"
>;

/**
 * `recibo`, `enviando`, `erro` e `falhaDoEnvio` são de SESSÃO, não da venda em si: gravá-los
 * faria um F5 depois de uma venda registrada reabrir a tela de recibo como
 * se a venda ainda estivesse em curso (risco medido na tarefa).
 *
 * Única exceção, e só como FATO: se a dúvida do envio está aberta
 * (`estado.talvezGravada` — a resposta de uma tentativa com esta chave se
 * perdeu e nenhuma resposta definitiva veio depois), OU `erro` é exatamente a
 * frase de rede (`MENSAGEM_DE_REDE_DA_VENDA`), OU o envio está no ar
 * (`enviando`: a resposta ainda não chegou, a venda pode já estar no banco),
 * grava `talvezGravada: true`. Sem isso o F5 apagava o aviso e o Cancelar
 * passava a dizer "Nada é registrado", levando a refazer uma venda que já
 * existia. O texto nunca vai ao disco; recusa antiga (estoque, permissão)
 * também não.
 */
export function serializarRascunho(
  estado: EstadoDaVenda,
  salvoEm: number | null = Date.now(),
): string {
  const {
    recibo: _recibo,
    enviando,
    erro,
    falhaDoEnvio: _falhaDoEnvio,
    talvezGravada,
    ...persistido
  } = estado;
  const comIncerteza =
    enviando || talvezGravada || erro === MENSAGEM_DE_REDE_DA_VENDA
      ? { ...persistido, talvezGravada: true }
      : persistido;
  // O carimbo (`salvoEm`, ISO) mora SÓ no disco: `lerRascunhoComIdade` o tira
  // antes de montar o estado. `null` = não carimba (é como um rascunho velho,
  // de antes do carimbo existir, é regravado enquanto a lojista não decide).
  return JSON.stringify(
    salvoEm !== null && Number.isFinite(salvoEm)
      ? { ...comIncerteza, salvoEm: new Date(salvoEm).toISOString() }
      : comIncerteza,
  );
}

/** Quanto um cupom aberto vale sem perguntar à lojista: 12 h. Passou disso —
 * ou virou o dia em São Paulo — o cupom volta, mas com aviso. */
export const VALIDADE_DO_RASCUNHO_MS = 12 * 3_600_000;

/** Type guard defensivo: JSON válido mas com a forma errada (itens não é
 * array, item sem `productId`, `chaveDeIdempotencia` que não é string) NÃO
 * vira um cupom torto na tela — vira `null`, como se não houvesse rascunho
 * nenhum. */
function pareceRascunhoValido(
  valor: unknown,
): valor is EstadoPersistidoNoRascunho {
  if (typeof valor !== "object" || valor === null) return false;
  const v = valor as Record<string, unknown>;

  if (typeof v.etapa !== "string") return false;
  if (typeof v.chaveDeIdempotencia !== "string") return false;
  if (typeof v.desconto !== "number") return false;
  if (typeof v.motivoDoDesconto !== "string") return false;
  if (!Array.isArray(v.itens)) return false;

  // Ressalva da revisão (r3): sem validar `cliente`, um rascunho sem esse
  // campo virava estado e o efeito de gravar/apagar lançava em
  // `estado.cliente.tipo` ANTES do removeItem — o rascunho envenenado
  // ficava em disco e toda abertura seguinte quebrava igual.
  if (typeof v.cliente !== "object" || v.cliente === null) return false;
  const tipoDoCliente = (v.cliente as { tipo?: unknown }).tipo;
  if (
    tipoDoCliente !== "sem_cliente" &&
    tipoDoCliente !== "cadastrado" &&
    tipoDoCliente !== "avulso"
  )
    return false;

  for (const item of v.itens) {
    if (typeof item !== "object" || item === null) return false;
    const i = item as Record<string, unknown>;
    if (typeof i.productId !== "string") return false;
    // Preço, quantidade e estoque alimentam o total e o teto do "+": um
    // rascunho com NaN/string aqui produziria um cupom que soma lixo.
    if (typeof i.preco !== "number" || !Number.isFinite(i.preco)) return false;
    if (typeof i.quantidade !== "number" || !Number.isFinite(i.quantidade))
      return false;
    if (typeof i.estoque !== "number" || !Number.isFinite(i.estoque))
      return false;
    // Opcional (rascunho antigo não tem): se veio, é um instante de verdade —
    // texto aqui viraria um teto de estoque decidido por lixo.
    if (
      i.estoqueLidoEm !== undefined &&
      (typeof i.estoqueLidoEm !== "number" || !Number.isFinite(i.estoqueLidoEm))
    )
      return false;
  }

  return true;
}

/**
 * Lê o rascunho gravado por `serializarRascunho`. NUNCA lança: `JSON.parse`
 * de valor torto (aspas quebradas, cauda cortada por quota estourada) cai
 * no `catch`; JSON válido mas com forma inesperada cai no
 * `pareceRascunhoValido`. As duas rotas devolvem `null`.
 *
 * A etapa restaurada passa por DUAS guardas antes de voltar, nesta ordem:
 *
 * 1. Contra a união FECHADA (`ETAPAS_DA_VENDA`), não só `typeof === "string"`
 *    (achado ANOTADO da rodada de correção): `pareceRascunhoValido` valida a
 *    FORMA (é string?), não o VOCABULÁRIO — storage adulterada no devtools
 *    do balcão, resíduo de uma versão futura que renomeie uma etapa, ou um
 *    deploy que troque o vocabulário produziriam uma etapa que não pertence
 *    a `EtapaDaVenda`. Sem esta guarda, `podeIrPara` (abaixo) cairia no seu
 *    `return true` final para qualquer etapa desconhecida — ela não é
 *    "fechamento" nem "recibo" — e devolveria um `EstadoDaVenda` cujo
 *    `etapa` não pertence ao tipo declarado; a tela de C3.2, que escolhe a
 *    camada por `estado.etapa`, não desenharia camada nenhuma.
 * 2. Contra `podeIrPara`: como o rascunho NUNCA guarda `recibo` (linha
 *    acima), um estado serializado com `etapa: "recibo"` — a venda foi
 *    registrada bem antes do rascunho ter sido apagado, achado BLOQUEIA da
 *    rodada de correção — voltaria com `etapa: "recibo"` e `recibo: null`,
 *    exatamente a combinação que `podeIrPara` declara impossível.
 *    `rascunho_restaurado` troca o estado inteiro sem passar por essa
 *    guarda, então o invariante não pode depender só de quem grava
 *    (`serializarRascunho`/o efeito do hook nunca persistirem uma venda
 *    fechada) — quem LÊ também recusa a combinação, rebaixando para
 *    `cupom`, a única etapa sempre segura.
 */
export function lerRascunho(
  bruto: string | null,
  agora: number = Date.now(),
): EstadoDaVenda | null {
  return lerRascunhoComIdade(bruto, agora)?.estado ?? null;
}

/** O rascunho lido, com o que a tela precisa para decidir se pergunta. */
export interface RascunhoLido {
  readonly estado: EstadoDaVenda;
  /** Quando foi gravado (ms). `null` = sem carimbo, ou carimbo ilegível. */
  readonly salvoEm: number | null;
  /** `true` = não é de hoje: sem carimbo (gravado antes de o carimbo existir),
   * com carimbo ilegível, de outro dia em São Paulo ou com mais de
   * `VALIDADE_DO_RASCUNHO_MS`. Quem lê NÃO apaga nada: o cupom volta, na etapa
   * `cupom`, e a lojista escolhe continuar ou descartar. */
  readonly velho: boolean;
}

/**
 * `lerRascunho` com a idade. As regras de forma, de vocabulário de etapa e de
 * `podeIrPara` (acima) valem iguais; a idade só acrescenta uma coisa: cupom
 * velho NUNCA reabre direto no Fechar venda (nem numa folha de variação ou num
 * aviso de ontem) — volta no cupom, com os itens, o cliente e o pagamento
 * intactos. Sem carimbo (o que o app gravava antes) conta como velho: a data é
 * desconhecida, e perguntar custa um toque, enquanto vender na conta errada
 * custa uma venda.
 */
export function lerRascunhoComIdade(
  bruto: string | null,
  agora: number = Date.now(),
): RascunhoLido | null {
  if (!bruto) return null;
  try {
    const objeto: unknown = JSON.parse(bruto);
    if (!pareceRascunhoValido(objeto)) return null;
    const {
      salvoEm: carimbo,
      talvezGravada,
      falhaDoEnvio: _falhaDoEnvioDoDisco,
      ...persistido
    } = objeto as typeof objeto & {
      salvoEm?: unknown;
      talvezGravada?: unknown;
      falhaDoEnvio?: unknown;
    };
    const salvoEm = lerCarimbo(carimbo);
    const velho = rascunhoEstaVelho(salvoEm, agora);
    const restaurado: EstadoDaVenda = {
      ...persistido,
      recibo: null,
      enviando: false,
      // Só o fato `true` exato volta, e volta como a constante do código —
      // nunca texto lido do disco.
      erro: talvezGravada === true ? MENSAGEM_DE_REDE_DA_VENDA : null,
      falhaDoEnvio: null,
      talvezGravada: talvezGravada === true,
    };
    const etapaConhecida = ETAPAS_DA_VENDA.includes(restaurado.etapa)
      ? restaurado.etapa
      : "cupom";
    const etapa = podeIrPara(restaurado, etapaConhecida)
      ? etapaConhecida
      : "cupom";
    const estado: EstadoDaVenda = velho
      ? { ...restaurado, etapa: "cupom", escolhaDeVariacao: null, aviso: null }
      : { ...restaurado, etapa };
    return { estado, salvoEm, velho };
  } catch {
    return null;
  }
}

/** O carimbo gravado, em ms — ou `null` se faltar ou não for uma data. */
function lerCarimbo(valor: unknown): number | null {
  if (typeof valor !== "string") return null;
  const ms = Date.parse(valor);
  return Number.isFinite(ms) ? ms : null;
}

function rascunhoEstaVelho(salvoEm: number | null, agora: number): boolean {
  if (salvoEm === null) return true;
  if (agora - salvoEm > VALIDADE_DO_RASCUNHO_MS) return true;
  return hojeEmSaoPaulo(new Date(salvoEm)) !== hojeEmSaoPaulo(new Date(agora));
}

// ============================================================================
// PASSO 8 — O HOOK (a única parte impura do arquivo)
// ============================================================================

interface ArmazenamentoDoRascunho {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export interface OpcoesDoVendaPresencial {
  /** Injetável para teste; padrão `window.localStorage`. */
  readonly armazenamento?: ArmazenamentoDoRascunho;
  /**
   * L10 — uid de quem está no caixa. O rascunho (com nome e WhatsApp de
   * cliente) vive em `admin_pdv_venda_draft:<uid>`: cada admin só lê, grava e
   * apaga o DELE. Sem uid o hook não lê nem grava rascunho nenhum (o cupom
   * continua vivo em memória) — nunca cai numa chave compartilhada.
   */
  readonly userId?: string;
  readonly gerarChave?: () => string;
  readonly agora?: () => number;
  /** Debounce da gravação do rascunho — padrão 300ms (mesma ordem de
   * grandeza do `delay` de `LocalBufferedInput`). */
  readonly atrasoDeGravacaoMs?: number;
}

function armazenamentoPadrao(): ArmazenamentoDoRascunho | null {
  // Molde de `useLocalStorage.ts`: em SSR/teste sem DOM, `window` não
  // existe — a ausência de armazenamento vira "sem rascunho", não um
  // `throw` na primeira renderização.
  if (typeof window === "undefined") return null;
  // Navegador com "bloquear dados de sites" (ou política de empresa): o próprio
  // ACESSO a `window.localStorage` lança SecurityError, e esta função roda no
  // render. Mesma saída da ausência de DOM: sem rascunho, a venda segue em
  // memória.
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export interface VendaPresencialEmUso {
  readonly estado: EstadoDaVenda;
  readonly despachar: (acao: AcaoDaVenda) => void;
  readonly subtotal: number;
  readonly total: number;
  readonly podeRegistrar: boolean;
  readonly limparCupom: () => void;
  /** `true` quando o estado inicial veio de um rascunho salvo (F5 no meio
   * de uma venda), não de um cupom novo. */
  readonly restaurado: boolean;
  /** Não `null` quando o cupom restaurado NÃO é de hoje (outro dia, mais de
   * 12 h, ou sem data): a tela tem de avisar e deixar a lojista escolher —
   * `continuarVendaAntiga` ou `limparCupom`. `salvoEm` é o instante em que foi
   * gravado (ms), ou `null` se a data se perdeu. Some sozinho ao registrar a
   * venda. */
  readonly rascunhoAntigo: {
    readonly salvoEm: number | null;
    /** O instante em que o cupom foi lido do disco (ms): a tela diz "desde
     * ontem" em relação a ESTE instante, sem consultar o relógio a cada desenho. */
    readonly lidoEm: number;
  } | null;
  /** "Continuar esta venda": o cupom velho passa a valer como de agora. */
  readonly continuarVendaAntiga: () => void;
}

/**
 * A máquina de estados do caixa, com rascunho e chave de idempotência.
 * NÃO chama Supabase nem `fetch` — C3.2 injeta as buscas por prop na tela e
 * C3.4 liga o fechamento de verdade.
 */
export function useVendaPresencial(
  opcoes: OpcoesDoVendaPresencial = {},
): VendaPresencialEmUso {
  const gerarChave = opcoes.gerarChave ?? gerarUuidV4;
  const atrasoDeGravacaoMs = opcoes.atrasoDeGravacaoMs ?? 300;

  // Refs para não recriar os efeitos a cada render por causa de uma opção
  // que quase sempre é a mesma função com identidade nova. A ESCRITA do
  // ref mora dentro de um `useEffect` sem lista de dependências (roda a
  // cada render, DEPOIS do commit) — nunca durante o corpo da função: é o
  // que a regra `react-hooks/refs` (eslint-plugin-react-hooks, baseada no
  // React Compiler) cobra, e é o mesmo molde de `useLeitorDeCodigo.ts:164`
  // e `useBuscaCep.ts:50-51`.
  const gerarChaveRef = useRef(gerarChave);
  useEffect(() => {
    gerarChaveRef.current = gerarChave;
  });
  const armazenamentoRef = useRef(
    opcoes.armazenamento ?? armazenamentoPadrao(),
  );
  useEffect(() => {
    armazenamentoRef.current = opcoes.armazenamento ?? armazenamentoPadrao();
  });

  // `gerarChave` (a variável, não o ref) — o inicializador do `useReducer`
  // só roda UMA vez, na primeira renderização, então não há closure velha
  // para se preocupar aqui (o ref é para `limparCupom`, mais abaixo, que
  // precisa da versão MAIS RECENTE em uma callback de identidade estável).
  const [estado, despachar] = useReducer(reducerDaVenda, undefined, () =>
    estadoInicialDaVenda(gerarChave),
  );
  const [restaurado, setRestaurado] = useState(false);
  // O cupom restaurado que não é de hoje, à espera da decisão da lojista. Entra
  // na lista do efeito de gravar: enquanto houver decisão pendente a gravação
  // mantém o carimbo ANTIGO (o cupom não rejuvenesce sozinho, nem por um bipe).
  const [rascunhoAntigo, setRascunhoAntigo] = useState<{
    readonly salvoEm: number | null;
    readonly lidoEm: number;
  } | null>(null);
  const agoraRef = useRef(opcoes.agora ?? Date.now);
  useEffect(() => {
    agoraRef.current = opcoes.agora ?? Date.now;
  });

  // O bipe que responde tarde (a balconista já saiu do cupom, ou o envio já
  // começou) é descartado pela máquina de propósito — mas o leitor JÁ apitou,
  // então descartar em silêncio deixa a peça fora da venda sem ninguém saber.
  // O reducer é puro e não fala com a tela; quem despacha é que avisa, olhando
  // o estado do último render (um bipe responde depois de uma ida ao servidor,
  // sempre bem depois do render que mudou a etapa). Usa `toast` porque o
  // aviso do cupom (`estado.aviso`) só aparece na etapa "cupom", justamente a
  // que a balconista já deixou.
  const estadoRef = useRef(estado);
  useEffect(() => {
    estadoRef.current = estado;
  });
  const despacharDaTela = useCallback((acao: AcaoDaVenda) => {
    if (acao.tipo === "codigo_resolvido") {
      const atual = estadoRef.current;
      if (atual.enviando) {
        toast.error(
          `A leitura do código ${acao.codigo} chegou enquanto a venda estava sendo registrada e não foi adicionada. A peça não entrou nesta venda.`,
          { duration: 10_000 },
        );
      } else if (atual.etapa !== "cupom") {
        toast.error(
          `A leitura do código ${acao.codigo} chegou depois de você sair do cupom e não foi adicionada à venda. Se a peça for levada, bipe de novo.`,
          { duration: 10_000 },
        );
      }
    } else if (EDICOES_DO_CUPOM.has(acao.tipo) && estadoRef.current.enviando) {
      // Busca manual, cliente e desconto também caem no descarte do envio
      // pendente (o "Voltar à venda" leva ao cupom mesmo com o envio no ar):
      // sem aviso, o toque parecia ignorado. O mesmo texto do bipe.
      toast.error("Aguarde: a venda está sendo registrada.");
    }
    despachar(acao);
  }, []);

  // L10 — a chave do rascunho é DO USUÁRIO (`admin_pdv_venda_draft:<uid>`).
  // Sem uid não há chave: o hook não lê nem grava rascunho (o cupom vive em
  // memória) e jamais cai numa chave compartilhada entre admins.
  const chaveDoRascunho = opcoes.userId
    ? chaveDoUsuario(CHAVE_DO_RASCUNHO_DA_VENDA, opcoes.userId)
    : null;
  const chaveDoRascunhoRef = useRef(chaveDoRascunho);
  useEffect(() => {
    chaveDoRascunhoRef.current = chaveDoRascunho;
  });
  // Achado BLOQUEIA da rodada de correção: sinaliza para o efeito de
  // gravar/apagar (logo abaixo) que o commit de LEITURA do rascunho já
  // aconteceu. Um `useRef` marcado aqui dentro NÃO resolveria — o efeito de
  // gravação roda DEPOIS deste, no MESMO commit (a mesma "flush" de
  // effects), e veria o ref já ligado mesmo com `estado` ainda PRISTINO
  // (a ação `rascunho_restaurado` despachada abaixo só vira `estado` de
  // verdade no PRÓXIMO commit). Só um sinal que force um RE-RENDER —
  // `useState` — garante que o efeito de gravação só comece a agir a
  // partir do commit em que `estado` já é o estado restaurado.
  //
  // L10 — o sinal agora diz QUAL chave foi lida (e não só "já li"): quando o
  // dono muda com a tela montada, a chave nova ainda não foi lida e a gravação
  // fica parada até a leitura dela — senão o cupom do dono anterior, ainda em
  // memória, era gravado (ou o rascunho do novo dono era apagado) no mesmo
  // flush da troca.
  const [chaveLida, setChaveLida] = useState<string | null | undefined>(
    undefined,
  );
  const prontoParaGravar = chaveLida === chaveDoRascunho;

  // Lê o rascunho do usuário ao montar (e quando o dono troca) — um cupom em
  // curso sobrevive ao F5.
  const chaveAnteriorRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const anterior = chaveAnteriorRef.current;
    chaveAnteriorRef.current = chaveDoRascunho;
    if (typeof anterior === "string" && anterior !== chaveDoRascunho) {
      // O dono mudou com a tela montada: o cupom em memória (itens, nome e
      // WhatsApp de cliente) era do anterior e NÃO passa para o novo — nova
      // chave de idempotência incluída.
      despachar({ tipo: "cupom_limpo", novaChave: gerarChaveRef.current() });
      setRestaurado(false);
      setRascunhoAntigo(null);
    }

    const armazenamento = armazenamentoRef.current;
    if (!armazenamento || !chaveDoRascunho) {
      // Sem armazenamento (SSR/teste sem DOM) ou sem usuário não há rascunho
      // para esperar: libera a gravação já neste commit (ela também vai
      // encontrar `armazenamento`/chave nulos e não fazer nada).
      setChaveLida(chaveDoRascunho);
      return;
    }

    let bruto: string | null = null;
    try {
      bruto = armazenamento.getItem(chaveDoRascunho);
    } catch (erro) {
      console.error("Erro ao ler rascunho da venda no balcão:", erro);
    }

    const lidoEm = agoraRef.current();
    const lido = lerRascunhoComIdade(bruto, lidoEm);
    if (lido) {
      despachar({ tipo: "rascunho_restaurado", estado: lido.estado });
      setRestaurado(true);
      // Cupom que não é de hoje NÃO é apagado nem aceito em silêncio: a tela
      // pergunta (continuar ou descartar). O disco fica como está até lá.
      setRascunhoAntigo(lido.velho ? { salvoEm: lido.salvoEm, lidoEm } : null);
    }
    setChaveLida(chaveDoRascunho);
    // `despachar` do useReducer é estável entre renders e `gerarChaveRef` é um
    // ref — só a chave do dono dispara uma nova leitura.
  }, [chaveDoRascunho]);

  // Grava no debounce a cada mudança de estado — OU apaga, quando não há
  // nada que mereça sobreviver a um F5. `serializarRascunho` já recorta o
  // que NÃO é venda (recibo/enviando/erro, Passo 6) antes de escrever —
  // depender do objeto `estado` inteiro (em vez de listar
  // itens/cliente/pagamento/desconto um a um) é o que faz esta lista de
  // dependências ficar exaustiva de verdade: listar os campos à mão aqui
  // duplicaria, fora de vista, a mesma lista que `serializarRascunho` já
  // mantém, e as duas listas divergirem é o defeito clássico de
  // `exhaustive-deps` ignorado.
  //
  // Achado BLOQUEIA da rodada de correção, ainda de pé depois de juntar os
  // dois efeitos num só: no commit da MONTAGEM, este efeito roda no MESMO
  // flush que o efeito de leitura (acima, declarado primeiro) — mas
  // `estado` aqui AINDA é o pristino (o `despachar({tipo:
  // "rascunho_restaurado", ...})` do efeito de leitura só vira `estado` de
  // verdade no commit SEGUINTE). Um cupom vazio é "nada a guardar", então
  // este efeito apagava um rascunho válido em disco antes mesmo de a
  // restauração ser aplicada — o cupom só voltava ao disco
  // `atrasoDeGravacaoMs` depois, quando o re-render com o estado restaurado
  // reagendava a gravação; se a tela remontasse (F5, popstate) DENTRO
  // dessa janela, o cleanup cancelava o `setTimeout` e o rascunho sumia
  // para sempre. A guarda `prontoParaGravar` (setada pelo efeito de
  // leitura, sempre, restaurando ou não) resolve isto: este efeito não
  // toca no armazenamento até o PRÓXIMO commit, o que garante que `estado`
  // já é o estado restaurado quando ele decide gravar ou apagar.
  //
  // A gravação PENDENTE (a que o `setTimeout` ainda não disparou) fica numa ref
  // para quem SAI da tela poder adiantá-la — ver o efeito de "grava ao sair"
  // logo abaixo. Cada rodada deste efeito começa zerando a ref: o ramo de
  // "nada a guardar" (e o de recibo) não pode deixar para trás a gravação
  // pendente de uma rodada anterior.
  const gravacaoPendenteRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    gravacaoPendenteRef.current = null;
    if (!prontoParaGravar || !chaveDoRascunho) return;

    const armazenamento = armazenamentoRef.current;
    if (!armazenamento) return;

    const cupomSemNadaAGuardar =
      estado.itens.length === 0 &&
      estado.pagamento === null &&
      estado.desconto === 0 &&
      estado.cliente.tipo === "sem_cliente";

    if (estado.recibo !== null || cupomSemNadaAGuardar) {
      try {
        armazenamento.removeItem(chaveDoRascunho);
      } catch (erro) {
        console.error("Erro ao apagar rascunho da venda no balcão:", erro);
      }
      return;
    }

    const gravar = () => {
      clearTimeout(identificador);
      gravacaoPendenteRef.current = null;
      try {
        armazenamento.setItem(
          chaveDoRascunho,
          // Decisão pendente = carimbo antigo (ou nenhum, se a data se perdeu);
          // sem pendência, a hora desta gravação.
          serializarRascunho(
            estado,
            rascunhoAntigo ? rascunhoAntigo.salvoEm : agoraRef.current(),
          ),
        );
      } catch (erro) {
        // QuotaExceededError não pode derrubar a venda em curso — mesmo
        // cuidado de src/hooks/useOrders.ts:1291-1302. O cupom continua
        // vivo em memória; só o rascunho em disco fica desatualizado.
        console.error("Erro ao salvar rascunho da venda no balcão:", erro);
      }
    };
    gravacaoPendenteRef.current = gravar;
    const identificador = setTimeout(gravar, atrasoDeGravacaoMs);

    // Só cancela o relógio: a ref NÃO é zerada aqui, porque no desmonte o
    // efeito de "grava ao sair" (abaixo) ainda precisa dela. Em toda rodada
    // nova ela é zerada ou reescrita no começo do efeito.
    return () => clearTimeout(identificador);
  }, [
    estado,
    atrasoDeGravacaoMs,
    prontoParaGravar,
    chaveDoRascunho,
    rascunhoAntigo,
  ]);

  // GRAVA AO SAIR. O atraso acima evita escrever a cada toque, mas o cleanup
  // dele cancela o relógio — e sair da tela (o balcão fecha) ou esconder/fechar
  // a página dentro desse atraso deixava o último bipe só na memória. Aqui a
  // gravação pendente é adiantada, mas pode falhar se o armazenamento estiver
  // indisponível. O que já foi gravado ou apagado não é tocado.
  useEffect(() => {
    const gravarAgora = () => gravacaoPendenteRef.current?.();
    const aoMudarVisibilidade = () => {
      if (document.visibilityState === "hidden") gravarAgora();
    };
    window.addEventListener("pagehide", gravarAgora);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    return () => {
      window.removeEventListener("pagehide", gravarAgora);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      gravarAgora();
    };
  }, []);

  // "Continuar esta venda": a decisão pendente cai, e o efeito de gravar acima
  // (que depende dela) regrava o MESMO cupom com a hora de agora.
  const continuarVendaAntiga = useCallback(() => {
    setRascunhoAntigo(null);
  }, []);

  const limparCupom = useCallback(() => {
    despachar({ tipo: "cupom_limpo", novaChave: gerarChaveRef.current() });
    setRascunhoAntigo(null);
    const armazenamento = armazenamentoRef.current;
    const chave = chaveDoRascunhoRef.current;
    if (!armazenamento || !chave) return;
    try {
      armazenamento.removeItem(chave);
    } catch (erro) {
      console.error("Erro ao apagar rascunho da venda no balcão:", erro);
    }
  }, []);

  const subtotal = useMemo(() => subtotalDaVenda(estado.itens), [estado.itens]);
  const total = useMemo(() => totalDaVenda(estado), [estado]);
  const podeRegistrar = useMemo(
    () => vendaPodeSerRegistrada(estado).ok,
    [estado],
  );

  return {
    estado,
    despachar: despacharDaTela,
    subtotal,
    total,
    podeRegistrar,
    limparCupom,
    restaurado,
    // Venda registrada: o aviso não faz mais sentido (o recibo é outra tela).
    rascunhoAntigo: estado.recibo === null ? rascunhoAntigo : null,
    continuarVendaAntiga,
  };
}
