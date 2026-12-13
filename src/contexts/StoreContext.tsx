import { aplicarCorDaLoja } from "@/config/branding";
import { atualizarPagamentoDaLojaPeloBanco } from "@/config/configuracaoDaLoja";
import {
  ContextoDoFreteDaLoja,
  contextoDaLojaParaFrete,
} from "@/contexts/ContextoDoFreteDaLoja";
import { useAuth } from "@/hooks/useAuth";
import { useSyncListener } from "@/hooks/useDataVault";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import { pedirBannersNoBoot } from "@/lib/banners-da-vitrine";
import { catalogoIgual, produtoIgual } from "@/lib/comparar-produtos";
import { DataVault } from "@/lib/dataVault";
import { abrirCatalogoEmVoo } from "@/lib/deposito-do-catalogo";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { espelhoLegado, precoFinalDaOpcao } from "@/lib/estrategias-de-frete";
import { formasPagamentoNaEntregaValidas } from "@/lib/formas-de-pagamento-na-entrega";
import {
  diasDaEntregaPropria,
  entregaPropriaLigada,
} from "@/lib/guarda-de-frete";
import {
  avisoDaListaQueMudou,
  ehListaQueMudou,
} from "@/lib/listas-mudaram-em-outro-aparelho";
import { liberacoesDaLinha } from "@/lib/loja-se-preparando";
import { mapProductFromDB } from "@/lib/mappers";
import {
  mesclarProdutoNaLista,
  registroTocadoSobreARespostaDoProduto,
} from "@/lib/mescla-de-produtos";
import {
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { precoVendido } from "@/lib/preco-vendido";
import { RealtimeSyncEngine } from "@/lib/realtimeSyncEngine";
import { parseBrandingAssets } from "@/lib/storeIdentity";
import { supabase } from "@/lib/supabase";
import type { CartItem, Product, ShippingOption, StoreConfig } from "@/types";
import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { toast } from "sonner";

// Exportado porque a regra de cor efetiva (abaixo) é o dono único do contrato:
// quem precisa decidir "cor do banco x semente do build" pergunta aqui —
// App.tsx (meta theme-color) e o efeito de --primary deste arquivo.
// (definição movida para src/config/cor-da-loja.ts — ver motivo lá)
import { corPrimariaEfetiva, defaultStoreConfig } from "@/config/cor-da-loja";
export { corPrimariaEfetiva, defaultStoreConfig } from "@/config/cor-da-loja";

interface UpdateConfigOptions {
  // Já tratado como opcional na implementação (`options?.isCurrent`, com
  // guarda `isCurrent &&` antes de chamar) — só nunca tinha sido declarado
  // assim. Sem o `?`, qualquer chamador que precisasse mandar `silent`/
  // `silentSuccess` sem `isCurrent` (ex.: FormasDePagamentoCard, anotação 3
  // da revisão Opus do commit 085282c3) era forçado a inventar um `isCurrent`
  // que não tem função nenhuma ali.
  readonly isCurrent?: () => boolean;
  readonly silent?: boolean;
  /**
   * FORMAS DE PAGAMENTO POR LOJA (revisão Opus do commit 085282c3, anotação
   * 3): INDEPENDENTE de `silent` — `silent` cala TUDO (sucesso e erro);
   * `silentSuccess` cala só o "Configurações salvas" genérico, para um
   * chamador que já mostra o PRÓPRIO toast de sucesso mais específico
   * (ex.: "Pix ligado") sem duplicar. Os toasts de ERRO (RPC recusada,
   * write não confirmado) continuam saindo daqui — é aqui que mora o
   * acesso à mensagem crua da RPC, que o chamador não tem.
   */
  readonly silentSuccess?: boolean;
  /**
   * Caça 27/11 (migration 20261643000000): a lista que a TELA viu antes de
   * montar a lista nova — as vitrines e as formas na entrega são gravadas
   * INTEIRAS, e um aparelho com a tela velha apagava o que o outro acabou de
   * mudar. Vai no pedido só para a coluna que está sendo gravada; o banco
   * recusa (LST01) quando ela já não é a do banco, e aqui a configuração é
   * relida e a lojista avisada. Ausente = grava como sempre.
   */
  readonly vistos?: ListasVistas;
}

interface ListasVistas {
  /** `undefined` = a tela não tinha vitrine salva (vai como `null`). */
  readonly homeSections?: unknown;
  readonly formasPagamentoEntrega?: readonly string[];
}

interface StoreContextType {
  config: StoreConfig;
  isLoaded: boolean;
  products: Product[];
  incluirProduto: (produto: Product) => void;
  loadingProducts: boolean;
  /**
   * `true` quando a ÚLTIMA consulta do catálogo falhou (rede, servidor) e
   * nenhuma consulta posterior deu certo. Existe para a vitrine separar "a
   * rede falhou" de "a loja não tem produto" -- as duas deixavam `products`
   * vazio e `loadingProducts` falso, e a primeira visita com rede ruim
   * parecia loja vazia. Campo ACRESCENTADO: quem só lê `products` e
   * `loadingProducts` segue igual. Consulta que respondeu com lista vazia NÃO
   * é erro.
   */
  catalogoErro: boolean;
  /** Só fica true após aplicar uma resposta da rede nesta montagem, nunca do cofre. */
  catalogoDaRedeAplicado: boolean;
  /**
   * `id` do produto cuja última releitura pontual (`relerProduto`) falhou por
   * rede/servidor, ou `null` quando a conferência deu certo ou ainda não
   * falhou. Limpa no próximo sucesso da releitura, na chegada do catálogo da
   * rede ou em evento ao vivo daquele produto. Campo ACRESCENTADO e opcional.
   */
  produtoReleituraErro?: string | null;
  /**
   * `true` enquanto `products` é só a PRIMEIRA página do catálogo: 1ª visita
   * (nada na tela) de loja com mais de uma página. A vitrine mostra a página
   * logo, e o resto continua baixando. Enquanto baixa, `loadingProducts`
   * segue `true` (quem conclui "nenhum produto" pelo fim do carregamento
   * espera); se o resto FALHA, `loadingProducts` vira `false` com este campo
   * ainda `true` e `catalogoErro` ligado: lista incompleta, não "loja sem o
   * produto". Volta a `false` quando o catálogo inteiro (rede ou cofre)
   * chega. Campo ACRESCENTADO e opcional: ausente lê como `false`.
   *
   * LISTA INCOMPLETA (02/12/2026) = `catalogoParcial && catalogoErro`: a 1ª
   * página está na tela e uma seguinte falhou. É o estado em que a vitrine e a
   * busca avisam "só parte da loja"; `fetchProducts` (o toque da cliente) e o
   * evento `online` continuam da última chave lida, sem recomeçar da página 1.
   */
  catalogoParcial?: boolean;
  /**
   * `true` quando a leitura da configuração da loja FALHOU (rede, servidor) e
   * não há nada de verdade na tela: nem cópia salva no aparelho, nem resposta
   * do servidor (a resposta "ainda não há linha" conta como resposta). Nesse
   * caso `isLoaded` já é `true` (a loja segue de pé), mas `config` é a de
   * fábrica — sem nome, logo, endereço, WhatsApp nem CEP —, e quem lê isso como
   * "a lojista não preencheu nada" mente. Volta a `false` quando chega a cópia
   * do aparelho ou a resposta do servidor. Campo ACRESCENTADO e opcional: quem
   * só lê `config` e `isLoaded` segue igual; ausente lê como `false`.
   */
  configIndisponivel?: boolean;
  /**
   * Devolve `true` se a configuração foi mesmo gravada, `false` se não.
   *
   * Era `Promise<void>` e engolia qualquer falha — RLS, sessão expirada, rede —
   * devolvendo normalmente. Todo chamador seguia para `onSetDirty(false)`,
   * fechava modal e mostrava toast de sucesso em cima de uma gravação que não
   * aconteceu (ADMIN-010, #94).
   *
   * Quem chama TEM de olhar o retorno. Sem opções, o aviso de erro sai daqui.
   * `silent` delega os avisos ao chamador. Com `isCurrent`, false também pode
   * significar resposta não entregue ao contexto atual, sem desfazer a RPC.
   */
  updateConfig: (
    updates: Partial<StoreConfig>,
    options?: UpdateConfigOptions,
  ) => Promise<boolean>;
  refresh: (options?: { onlyConfig?: boolean }) => Promise<void>;
  fetchProducts: () => Promise<void>;
  /**
   * Relê UM produto (por id, na mesma fonte do catálogo) e troca só ele na
   * lista e no cofre offline. Para a volta à ficha do produto: o catálogo
   * inteiro de uma loja grande são vários MB no celular. Linha ausente na
   * fonte (pausado para a cliente, excluído) tira o produto da lista, como a
   * releitura do catálogo inteiro tiraria. Falha de rede não muda nada.
   */
  relerProduto: (id: string) => Promise<void>;
  calculateShipping: (
    cart: CartItem[],
    selectedOption?: ShippingOption | null,
  ) => number;
}

// ── Conferência do retorno de upsert_store_config (ADMIN-010 / #94, parte 2) ──
//
// A RPC tem lista fixa de colunas no INSERT e no ON CONFLICT DO UPDATE:
// qualquer chave de `config_json` fora dela é descartada em silêncio, e a
// função ainda faz `updated_at = now()` e devolve sucesso -- foi assim que
// `home_sections` nunca gravou. O conserto de #94 já garantia "só declara
// sucesso se a RPC não devolveu erro", mas isso confia no STATUS de quem
// grava, não no que foi gravado. A RPC termina com
// `RETURNING to_jsonb(public.store_config.*) INTO result`, ou seja, já
// devolve a linha inteira como ficou -- e é isso que passamos a conferir.
//
// Tipo de cada coluna que a RPC aceita, para decidir COMO comparar o valor
// enviado (JS) contra o valor devolvido (Postgres -> JSON -> JS). A
// comparação atravessa essa fronteira, então igualdade estrita ingênua dá
// falso positivo (numeric pode ter sido mandado como string; array e jsonb
// não são `===`) -- e falso positivo aqui é pior que o defeito original: a
// lojista grava certo e a tela diz que deu erro.
type TipoColunaStoreConfig =
  | "numeric"
  | "boolean"
  | "texto"
  | "texto_array"
  | "home_sections"
  | "branding_assets"
  | "carimbo";

// `Map`, não `Record` -- `chave` vem do banco (nome de coluna que a RPC
// devolveu) e indexar objeto com string vinda de fora é exatamente o que
// `security/detect-object-injection` aponta (o `in`/`[]` de baixo enxergam
// o PROTÓTIPO do objeto, não só as chaves próprias). `Map.get` não confunde
// chave com propriedade herdada.
export const TIPO_DAS_COLUNAS_STORE_CONFIG = new Map<
  string,
  TipoColunaStoreConfig
>([
  ["free_shipping_min", "numeric"],
  ["free_shipping_card_style", "texto"],
  ["shipping_fee", "numeric"],
  ["local_delivery_fee", "numeric"],
  // "Como entrego na minha cidade" (16/10/2026): entrega própria ligada e o
  // prazo dela — sem entrada aqui `updateConfig` gravaria a coluna mas o
  // comparador de "gravou mesmo?" acusaria falha (coluna desconhecida nunca
  // confirma). Num banco SEM a migration a RPC descarta a chave, a coluna
  // não volta na linha, e a falha é a resposta certa (não gravou).
  ["local_delivery_enabled", "boolean"],
  ["local_delivery_days", "numeric"],
  ["whatsapp_number", "texto"],
  ["share_text", "texto"],
  ["business_hours", "texto"],
  ["enable_reviews", "boolean"],
  ["enable_coupons", "boolean"],
  ["logo_url", "texto"],
  ["primary_color", "texto"],
  ["secondary_color", "texto"],
  ["accent_color", "texto"],
  ["branding_assets", "branding_assets"],
  ["theme_mode", "texto"],
  ["real_time_sales_alerts", "boolean"],
  ["push_marketing_enabled", "boolean"],
  ["min_app_version", "texto"],
  ["store_name", "texto"],
  ["store_city", "texto"],
  ["store_state", "texto"],
  // 20261167000000: endereço e descrição da página Sobre a Loja — sem
  // entrada aqui o save "grava" mas o comparador acusa falha (coluna
  // desconhecida nunca fica "confirmada").
  ["store_address", "texto"],
  ["store_description", "texto"],
  // 20261239000000: razão social, CNPJ/CPF e e-mail de atendimento — mesma
  // razão: sem entrada aqui o save "grava" mas o comparador acusa falha.
  ["store_legal_name", "texto"],
  ["store_legal_document", "texto"],
  ["store_support_email", "texto"],
  ["origin_cep", "texto"],
  ["shipping_provider", "texto"],
  ["enabled_shipping_methods", "texto_array"],
  ["shipping_coverage", "texto"],
  ["local_cep_range", "texto"],
  ["home_sections", "home_sections"],
  // 20261171000000: estratégias de frete NACIONAL (T3, 23/09/2026) — sem
  // entrada aqui `updateConfig` gravaria a coluna mas o comparador de
  // "gravou mesmo?" acusaria falha (coluna desconhecida nunca confirma).
  ["national_shipping_strategy", "texto"],
  ["national_shipping_min", "numeric"],
  ["national_discount_type", "texto"],
  ["national_discount_value", "numeric"],
  ["national_benefit_scope", "texto"],
  // 20261174000000: formas de pagamento por loja (pix/card/cash na
  // entrega) — sem entrada aqui `updateConfig` gravaria a coluna mas o
  // comparador de "gravou mesmo?" acusaria falha (coluna desconhecida
  // nunca confirma). "texto_array": mesma comparação sensível a ORDEM de
  // `enabled_shipping_methods` (o servidor preserva a ordem que o front
  // manda — nunca reordena).
  ["formas_pagamento_entrega", "texto_array"],
  // 20261652000000: "Está certo" da Loja pronta. O front manda `true` e o
  // banco devolve a DATA que carimbou (timestamptz) — "carimbo" confere isso.
  // Banco sem a migration descarta a chave e não a devolve: falha, como deve.
  ["entrega_confirmada_em", "carimbo"],
  ["pagamento_confirmado_em", "carimbo"],
]);

// Lê a confirmação da Loja pronta (20261652000000). Coluna PRESENTE: vazia
// (`null`) = loja nova que ainda não confirmou; com data = confirmou. Coluna
// AUSENTE (banco atrasado, sem a migration): o campo nem entra na config, e a
// Loja pronta lê ausência como confirmado, como antes da migration. Entrar
// com `true` inventado faria a config lida diferir do cofre a cada carga e
// regravá-lo à toa. `jaLido` cobre o cache offline, já em camelCase.
function lerConfirmacao(
  campo: "entregaConfirmada" | "pagamentoConfirmado",
  carimbo: unknown,
  jaLido: unknown,
): Partial<Pick<StoreConfig, "entregaConfirmada" | "pagamentoConfirmado">> {
  if (carimbo !== undefined) return { [campo]: carimbo !== null };
  if (typeof jaLido === "boolean") return { [campo]: jaLido };
  return {};
}

// Normaliza um valor de `home_sections` para comparação POR VALOR: ordena
// as chaves de OBJETO (o round-trip por `jsonb` pode reordenar objeto --
// medido: enviou {id, title, active, type, maxItems, productIds, isCustom}
// e voltou {id, type, title, active, isCustom, maxItems, productIds}) e
// preserva a ORDEM de ARRAY (é a ordem das vitrines na home, e ela
// importa). `Object.entries`/`Object.fromEntries` em vez de indexar com
// `chave` -- mesmo motivo do Map acima.
function normalizarHomeSections(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalizarHomeSections);
  if (v && typeof v === "object") {
    const entradasOrdenadas = Object.entries(v as Record<string, unknown>)
      .sort(([chaveA], [chaveB]) =>
        chaveA < chaveB ? -1 : chaveA > chaveB ? 1 : 0,
      )
      .map(([chave, valor]) => [chave, normalizarHomeSections(valor)] as const);
    return Object.fromEntries(entradasOrdenadas);
  }
  return v;
}

// `home_sections` carrega `productIds`, um ARRAY -- comparar por `===`
// campo a campo compara REFERÊNCIA, e o array que a RPC devolve (saído do
// JSON.parse da resposta) nunca é `===` ao array da tela, mesmo com o
// mesmo conteúdo. `[] === []` é sempre `false`. Por isso a comparação
// serializa o valor NORMALIZADO -- por valor, recursiva.
function homeSectionsForamGravadas(
  enviado: unknown,
  gravado: unknown,
): boolean {
  if (!Array.isArray(enviado) || !Array.isArray(gravado)) return false;
  if (enviado.length !== gravado.length) return false;
  return (
    JSON.stringify(normalizarHomeSections(enviado)) ===
    JSON.stringify(normalizarHomeSections(gravado))
  );
}

// O pacote atravessa jsonb: ordem de chaves não importa, ordem dos originais sim.
// Validar ambos impede que uma resposta malformada seja aceita como confirmação.
function brandingAssetsIguais(enviado: unknown, gravado: unknown): boolean {
  if (enviado === null || enviado === undefined) return gravado === enviado;
  try {
    return (
      JSON.stringify(normalizarHomeSections(parseBrandingAssets(enviado))) ===
      JSON.stringify(normalizarHomeSections(parseBrandingAssets(gravado)))
    );
  } catch {
    return false;
  }
}

// Caça 27/11 (20261643000000): a lista vista de cada coluna de lista INTEIRA
// que este pedido grava, no nome da coluna. Vai em `config_json.vistos`, fora
// de `dbUpdates`: não é coluna, então a conferência do que foi gravado não a
// cobra. Cópia por valor, tirada antes do await.
function listasVistasDoPedido(
  vistos: ListasVistas | undefined,
  dbUpdates: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!vistos) return null;
  const saida: Record<string, unknown> = {};
  if ("home_sections" in dbUpdates && "homeSections" in vistos)
    saida.home_sections = JSON.parse(
      JSON.stringify(vistos.homeSections ?? null),
    );
  if (
    "formas_pagamento_entrega" in dbUpdates &&
    Array.isArray(vistos.formasPagamentoEntrega)
  )
    saida.formas_pagamento_entrega = [...vistos.formasPagamentoEntrega];
  return Object.keys(saida).length > 0 ? saida : null;
}

// DECISÃO — o caso do COALESCE no ramo INSERT (linha nova) da RPC:
//
// upsert_store_config aplica COALESCE(..., default) em várias colunas só no
// ramo de INSERT (primeira gravação, quando a linha id=1 ainda não existe).
// Se alguém mandasse `null` explícito para uma dessas colunas nesse ramo, o
// banco gravaria o default, não o `null` pedido -- e o comparador abaixo
// trata isso como FALHA de propósito, porque o pedido não foi honrado.
//
// Hoje isso é inalcançável pelo app: (1) toda chave que algum ponto da UI
// manda como `null` explícito hoje -- storeCity, storeState em
// AdminSettingsView -- é coluna SEM COALESCE (grava null de verdade, sem
// substituição); nenhum chamador de updateConfig() (AdminShippingView,
// AdminWhatsAppConfigView, AdminCouponsView, AdminReviewsView, AdminPushView,
// AdminCarouselsView) manda `null` para whatsapp_number, share_text,
// business_hours, primary_color, theme_mode, enable_reviews, enable_coupons,
// real_time_sales_alerts, push_marketing_enabled, shipping_provider,
// shipping_coverage, free_shipping_min ou local_delivery_fee -- que são as
// colunas com COALESCE. E (2) a linha id=1 já existe antes de qualquer save
// ser alcançável: `fetchConfig` cria essa linha automaticamente (para admin)
// assim que a tela carrega, então `updateConfig` nunca bate no ramo INSERT
// na prática. Se isso um dia mudar, o comparador não finge sucesso.
function valorFoiGravado(
  tipo: TipoColunaStoreConfig,
  enviado: unknown,
  gravado: unknown,
): boolean {
  // `null` explícito ("a loja não disse" / "limpar campo") tem de continuar
  // `null` -- exceto no caso do COALESCE-no-INSERT acima, que é um "não",
  // de propósito, não um "sim" disfarçado.
  if (enviado === null) return gravado === null;

  switch (tipo) {
    case "branding_assets":
      return brandingAssetsIguais(enviado, gravado);
    case "numeric": {
      // `Number(null) === 0` e `Number("") === 0` -- coagir os DOIS lados
      // pelo `Number(...)` abaixo faria o banco devolver `null` (= não
      // gravou) ou a tela mandar string vazia (input limpo) passarem como
      // confirmação de um `0` pedido/gravado. A assimetria é proposital:
      // o que o banco devolveu é o FATO (nunca coagido); só o que a tela
      // mandou pode vir em formato frouxo.
      if (gravado === null || gravado === undefined) return false;
      if (typeof enviado === "string" && enviado.trim() === "") return false;
      // O front às vezes manda number, às vezes string (input não
      // parseado); o banco sempre devolve number. Comparar pelo valor, não
      // pelo tipo do JS.
      const numEnviado = Number(enviado);
      return !Number.isNaN(numEnviado) && Number(gravado) === numEnviado;
    }
    case "boolean":
      // Comparação estrita: só bate se o valor gravado for exatamente o
      // booleano pedido -- string "false" ou 0 não contam como confirmação.
      return typeof gravado === "boolean" && gravado === enviado;
    case "texto":
      return gravado === enviado;
    case "texto_array":
      // Comparação por valor da lista inteira, em vez de indexar os dois
      // arrays por `i` -- mesmo motivo do Map acima (evita
      // `security/detect-object-injection`) e continua sensível a ORDEM
      // (é como a comparação elemento a elemento original se comportava).
      return (
        Array.isArray(gravado) &&
        Array.isArray(enviado) &&
        gravado.length === enviado.length &&
        JSON.stringify(gravado) === JSON.stringify(enviado)
      );
    case "home_sections":
      return homeSectionsForamGravadas(enviado, gravado);
    case "carimbo":
      // Só `true` é pedido válido; confirma quando o banco devolve a data.
      return (
        enviado === true && typeof gravado === "string" && gravado.trim() !== ""
      );
    default:
      // Coluna que este mapa não conhece: dúvida, nunca sucesso.
      return false;
  }
}

const StoreContext = createContext<StoreContextType | undefined>(undefined);

// Contrato de identidade do shareText (só na LEITURA, não é migration): o
// texto padrão (nunca customizado pela loja) cita o nome da loja QUANDO o
// banco tem um (store_name). Sem store_name, o texto volta neutro, sem marca
// nenhuma: a igualdade byte a byte com o padrão é o que impede o mount de
// gravar config "nova" no DataVault sem nada ter mudado (medido: compor com
// branding.appName quebrava essa igualdade e disparava um put a cada
// primeiro carregamento). O padrão ANTIGO ("...na IKCOUS!"), que lojas
// criadas antes carregam no banco, conta como padrão. Texto customizado
// nunca é sobrescrito. O DEFAULT da coluna no banco ("Confira os produtos da
// Ikous!") também conta: loja que nunca editou o texto o herdou.
const SHARE_TEXT_PADRAO_ANTIGO = "Olha que achei na IKCOUS!";
const SHARE_TEXT_PADRAO_DO_BANCO = "Confira os produtos da Ikous!";
function componhaShareText(
  bruto: string | undefined,
  storeName: string | undefined,
): string {
  const texto = bruto ?? defaultStoreConfig.shareText;
  if (
    texto !== defaultStoreConfig.shareText &&
    texto !== SHARE_TEXT_PADRAO_ANTIGO &&
    texto !== SHARE_TEXT_PADRAO_DO_BANCO
  ) {
    return texto;
  }
  return storeName
    ? `Olha que achei na ${storeName}!`
    : defaultStoreConfig.shareText;
}

// Espera (ms) de cada nova tentativa AUTOMÁTICA do catálogo depois de uma
// falha: crescente e com TETO de 3 -- o tamanho desta lista é o limite, não
// existe laço. Toque manual em "Tentar de novo" zera a contagem.
const ESPERAS_DO_CATALOGO_MS: readonly number[] = [2000, 5000, 10000];
// Quem já vê a cópia do aparelho ganha UMA releitura automática, e sem pressa:
// cada uma baixa o catálogo inteiro de um servidor que já não está respondendo.
const ESPERA_DA_RELEITURA_DA_COPIA_MS = 30_000;

// O catálogo é lido em páginas de 200 produtos, até acabar. Antes era um corte
// seco em 200 (`.limit(200)`): a loja que passava disso perdia os produtos
// mais antigos da vitrine e da busca, sem aviso. O teto de páginas é só trava
// de segurança (10 mil produtos) -- nunca existe laço sem fim.
//
// Cada página continua POR CHAVE (27/11/2026), nunca por posição: pede só os
// produtos que vêm DEPOIS do último (data_cadastro, id) lido, na mesma ordem
// da consulta (data_cadastro mais nova primeiro, desempate por id crescente).
// Por posição (`.range(200, 399)`), produto pausado/excluído entre uma página
// e outra fazia a lista subir uma casa e o produto da fronteira (o 200º, o
// 400º...) não era lido por nenhuma das duas -- sumia da vitrine e, gravado
// no cofre offline, também da próxima visita. É o mesmo princípio do resumo
// do motor de sincronização (src/lib/realtimeSyncEngine.ts) e do sitemap.
const PRODUTOS_POR_PAGINA = 200;
const MAXIMO_DE_PAGINAS_DO_CATALOGO = 50;
// Prazo de CADA página (06/11/2026). Rede "pendurada" conecta e não responde:
// sem prazo o `loadingProducts` ficava `true` para sempre (esqueleto eterno) e
// o "Tentar de novo" nunca soltava. Generoso de propósito -- é uma página de
// 200 produtos com variações, e rede lenta mas viva não pode ser reprovada.
// Estourou: vira erro e cai no `catch` de `buscarProdutos` (aviso + tentativas).
const PRAZO_DA_PAGINA_DO_CATALOGO_MS = 25_000;
// Prazo de SALVAR a configuração da loja (07/11/2026): frete, formas de
// pagamento, frete grátis, contato... Sem ele o botão ficava em "Salvando"
// até o navegador desistir. O prazo só limita a ESPERA da tela: a gravação
// pode ter chegado ao servidor, por isso o estouro manda conferir, relê o
// estado real e nunca diz que "não foi feito".
const PRAZO_DE_SALVAR_A_CONFIG_MS = 20_000;

type RespostaDaPaginaDoCatalogo = { data: any[] | null; error: any };

/** De onde a próxima página continua: o último produto já lido. */
type ChaveDoCatalogo = { dataCadastro: string; id: string };

/**
 * O que a leitura em páginas já baixou quando uma página seguinte falhou: as
 * linhas, a chave do último produto (de onde continuar) e quantas páginas já
 * foram (o teto de páginas conta o total, não por tentativa).
 */
type PaginasJaLidasDoCatalogo = {
  linhas: any[];
  depoisDe: ChaveDoCatalogo;
  paginasLidas: number;
};

// Páginas já lidas só valem para retomar por este tempo (02/12/2026): preço e
// estoque da 1ª página envelhecem, e o catálogo completo é gravado no cofre do
// aparelho. Passou disso, a tentativa recomeça da página 1.
const VALIDADE_DAS_PAGINAS_JA_LIDAS_MS = 5 * 60_000;

/** Valor entre aspas na sintaxe do PostgREST (`\` e `"` escapados). */
function entreAspasDoPostgrest(valor: string): string {
  return `"${valor.replace(/[\\"]/g, "\\$&")}"`;
}

/**
 * Filtro do `.or()` que devolve só o que vem DEPOIS da chave na ordem
 * `data_cadastro desc, id asc`: cadastrado antes dela, ou no MESMO instante
 * com id maior (o desempate). A data vai como o banco a devolveu (texto com
 * microssegundos e fuso): passar por `Date` cortaria para milissegundos e a
 * página pularia (ou repetiria) produto cadastrado no mesmo milissegundo.
 * Aspas porque a data tem `.` e `:`, reservados na sintaxe do PostgREST.
 */
function filtroDepoisDaChave(chave: ChaveDoCatalogo): string {
  const data = entreAspasDoPostgrest(chave.dataCadastro);
  const id = entreAspasDoPostgrest(chave.id);
  return `data_cadastro.lt.${data},and(data_cadastro.eq.${data},id.gt.${id})`;
}

/** Chave da linha, ou `null` se o banco não mandou data e id em texto. */
function chaveDaLinha(linha: any): ChaveDoCatalogo | null {
  const dataCadastro = linha?.data_cadastro;
  const id = linha?.id;
  if (typeof dataCadastro !== "string" || dataCadastro === "") return null;
  if (typeof id !== "string" || id === "") return null;
  return { dataCadastro, id };
}

function semLinhasRepetidas(linhas: any[]): any[] {
  // Rede de segurança: a leitura por chave não repete linha, mas um produto
  // cuja data de cadastro mudasse entre duas páginas poderia vir de novo. A
  // primeira ocorrência vale.
  const vistos = new Set<unknown>();
  return linhas.filter((linha) => {
    const id = linha?.id;
    if (id === undefined || id === null) return true;
    if (vistos.has(id)) return false;
    vistos.add(id);
    return true;
  });
}

/**
 * Lê TODAS as páginas do catálogo e só então devolve. Falha em qualquer página
 * depois da primeira devolve erro e NENHUMA linha: catálogo pela metade não
 * pode se passar por completo (nem na tela, nem no cofre offline). Loja com
 * menos de uma página faz uma consulta só. Quem decide ficar com a cópia que
 * já estava na tela é o chamador, que recebe o erro.
 *
 * `lerPagina` recebe a chave do último produto lido (`null` na primeira
 * página) e o tamanho da página, e devolve a consulta já com o filtro
 * `filtroDepoisDaChave`, a ordem `data_cadastro desc, id asc` e o `limit`.
 *
 * `aoLerPrimeiraPagina` (opcional) recebe a 1ª página quando HÁ mais páginas
 * por vir, antes de pedi-las: quem chama pode mostrá-la como lista parcial
 * (01/12/2026). O retorno continua sendo o catálogo inteiro ou erro.
 *
 * `retomada` (opcional, 02/12/2026): `de` é o que uma leitura anterior já
 * baixou (as linhas e a chave do último produto) e a leitura CONTINUA dali, sem
 * pedir a página 1 de novo; `guardar` recebe o progresso depois de cada página
 * que deu certo, para a próxima tentativa partir de lá se esta falhar. O
 * retorno segue sendo o catálogo inteiro ou erro: nunca linhas pela metade.
 */
async function lerCatalogoEmPaginas(
  lerPagina: (
    depoisDe: ChaveDoCatalogo | null,
    tamanho: number,
  ) => PromiseLike<RespostaDaPaginaDoCatalogo>,
  aindaVale: () => boolean,
  aoLerPrimeiraPagina?: (linhas: any[]) => void,
  retomada?: {
    de: PaginasJaLidasDoCatalogo | null;
    guardar: (progresso: PaginasJaLidasDoCatalogo) => void;
  },
): Promise<RespostaDaPaginaDoCatalogo> {
  const lerComPrazo = async (
    depoisDe: ChaveDoCatalogo | null,
  ): Promise<RespostaDaPaginaDoCatalogo> => {
    try {
      return await aguardarComPrazo(
        Promise.resolve(lerPagina(depoisDe, PRODUTOS_POR_PAGINA)),
        PRAZO_DA_PAGINA_DO_CATALOGO_MS,
        () => erroDeConsultaSemResposta(),
      );
    } catch (erro) {
      return { data: null, error: erro };
    }
  };
  // Sem a chave do último produto não há de onde continuar: ler por posição
  // traria de volta o defeito do produto que some. Vira erro (nada de
  // catálogo pela metade), e o chamador fica com o que já estava na tela.
  const semChave = () => ({
    data: null,
    error: new Error("página do catálogo sem data de cadastro ou id no fim"),
  });
  let linhas: any[];
  let depoisDe: ChaveDoCatalogo | null;
  let paginaInicial = 1;
  if (retomada?.de) {
    // Continua de onde a leitura anterior parou: a 1ª página já está na tela.
    linhas = [...retomada.de.linhas];
    depoisDe = retomada.de.depoisDe;
    paginaInicial = retomada.de.paginasLidas;
  } else {
    const primeira = await lerComPrazo(null);
    if (primeira.error || !primeira.data) return primeira;
    if (primeira.data.length < PRODUTOS_POR_PAGINA) return primeira;

    linhas = [...primeira.data];
    depoisDe = chaveDaLinha(primeira.data[primeira.data.length - 1]);
    if (!depoisDe) return semChave();
    retomada?.guardar({ linhas: [...linhas], depoisDe, paginasLidas: 1 });
    aoLerPrimeiraPagina?.(primeira.data);
  }
  for (
    let pagina = paginaInicial;
    pagina < MAXIMO_DE_PAGINAS_DO_CATALOGO;
    pagina += 1
  ) {
    // Consulta superada por outra mais nova: não gasta rede com o resto.
    if (!aindaVale()) {
      return { data: null, error: new Error("consulta de produtos superada") };
    }
    const resposta = await lerComPrazo(depoisDe);
    if (!aindaVale()) {
      return { data: null, error: new Error("consulta de produtos superada") };
    }
    if (resposta.error) return { data: null, error: resposta.error };
    if (!resposta.data) {
      return {
        data: null,
        error: new Error("página do catálogo voltou sem dados e sem erro"),
      };
    }
    if (resposta.data.length < PRODUTOS_POR_PAGINA) {
      linhas.push(...resposta.data);
      return { data: semLinhasRepetidas(linhas), error: null };
    }
    const proxima = chaveDaLinha(resposta.data[resposta.data.length - 1]);
    if (!proxima) return semChave();
    // Chave que não anda = resposta que ignorou o filtro: seguir só repetiria
    // a mesma página até o teto e o resto do catálogo nunca viria.
    if (
      proxima.dataCadastro === depoisDe.dataCadastro &&
      proxima.id === depoisDe.id
    ) {
      return {
        data: null,
        error: new Error("página do catálogo não avançou a chave"),
      };
    }
    linhas.push(...resposta.data);
    depoisDe = proxima;
    retomada?.guardar({
      linhas: [...linhas],
      depoisDe,
      paginasLidas: pagina + 1,
    });
  }
  console.warn(
    `[StoreContext] catálogo passou de ${MAXIMO_DE_PAGINAS_DO_CATALOGO} páginas; o resto não foi lido`,
  );
  return { data: semLinhasRepetidas(linhas), error: null };
}

// Mesma ideia para a CONFIGURAÇÃO da loja (nome, WhatsApp, frete, cores): na
// primeira visita com rede ruim a consulta falhava e a loja seguia com a
// configuração de fábrica até a cliente recarregar a página. Espera crescente
// e TETO de 3 -- o tamanho da lista é o limite. Rede que volta (`online`) ou
// aba que volta a ficar visível também tentam de novo, com fôlego novo.
const ESPERAS_DA_CONFIG_MS: readonly number[] = [1000, 2000, 4000];
// Rajada de eventos de rede (sinal piscando, aba trocando) não vira rajada de pedidos.
const MINIMO_ENTRE_RETOMADAS_DA_CONFIG_MS = 3000;
// Prazo da LEITURA da configuração (07/11/2026). Rede "pendurada" conecta e não
// responde: sem prazo `isLoaded` ficava falso (painel em "Carregando...", Salvar
// desligado, endereço do checkout sem preencher) e a retomada recusava rodar
// por haver "consulta em voo". Estourou: vira "sem resposta" (mesmo caminho da
// falha de rede), a tela solta e as tentativas automáticas e a retomada voltam
// a funcionar. É uma linha só (nome, frete, cores): 20 s, como o de salvar.
const PRAZO_DA_LEITURA_DA_CONFIG_MS = 20_000;

// O que o tempo real tocou durante a consulta vale mais que a resposta
// (tirada do servidor antes do evento) -- na tela e no cofre offline.
// Passada única O(N + K) mantendo a mesma ordem e semântica de
// `mesclarProdutoNaLista` + `registroTocadoSobreARespostaDoProduto`.
export function mesclarTocadosNoVoo(
  lista: Product[],
  tocadosNoVoo: ReadonlyMap<string, Product | null>,
): Product[] {
  if (tocadosNoVoo.size === 0) return lista;

  const aplicados = new Set<string>();
  const resultado: Product[] = [];

  for (const produto of lista) {
    if (!tocadosNoVoo.has(produto.id)) {
      resultado.push(produto);
      continue;
    }
    const registro = tocadosNoVoo.get(produto.id);
    aplicados.add(produto.id);
    if (registro === null || registro === undefined) {
      continue;
    }
    resultado.push(registroTocadoSobreARespostaDoProduto(registro, produto));
  }

  for (const [id, registro] of tocadosNoVoo) {
    if (registro !== null && !aplicados.has(id)) {
      resultado.push(registro);
    }
  }

  return resultado;
}

/**
 * Lê `pagamento_online` e `mp_public_key` apenas das colunas cruas do banco
 * (snake_case). Falha fechada: tipo errado ou ausência não entra no objeto,
 * deixando a ficha do HTML (ou falha fechada) decidir.
 */
function pagamentoPublicoDaLinha(
  data: Record<string, unknown>,
): Pick<StoreConfig, "pagamentoOnline" | "mpPublicKey"> {
  const resultado: Pick<StoreConfig, "pagamentoOnline" | "mpPublicKey"> = {};
  if (typeof data.pagamento_online === "boolean") {
    resultado.pagamentoOnline = data.pagamento_online;
  }
  if (data.mp_public_key === null) {
    resultado.mpPublicKey = null;
  } else if (typeof data.mp_public_key === "string") {
    const chave = data.mp_public_key.trim();
    resultado.mpPublicKey = chave ? chave : null;
  }
  return resultado;
}

/** Nunca grava `pagamentoOnline`/`mpPublicKey` no cofre offline: cache velho não liga pagamento sem confirmação do banco. */
function semPagamentoPublico(
  configParaCofre: StoreConfig,
): Omit<StoreConfig, "pagamentoOnline" | "mpPublicKey"> {
  const {
    pagamentoOnline: _pagamentoOnline,
    mpPublicKey: _mpPublicKey,
    ...resto
  } = configParaCofre;
  return resto;
}

export function StoreProvider({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { isAdmin, loading } = useAuth();
  // Canal de tempo real do catálogo (`datavault-sync`) só para o lojista:
  // cada venda vira 2 mensagens para CADA aparelho conectado, e o plano grátis
  // do Supabase limita as mensagens por segundo (Black Friday). Visitante e
  // cliente logada veem o dado novo ao abrir/voltar à aba/voltar a internet.
  const { isLeader } = useLeaderElection();
  const vaultRef = useRef<DataVault | null>(null);
  // O motor de tempo real precisa do cofre, e `ref` NÃO é dependência de
  // efeito: mudar `vaultRef.current` não reavalia nada. Este estado é o aviso
  // de que o cofre ficou pronto. Sem ele, numa aba em que o IndexedDB demora
  // mais que a rede (`isLoaded` também vem do `finally` do fetchConfig, que
  // não sabe nada do cofre), o efeito do realtime rodava com o cofre nulo,
  // desistia e nunca mais era reavaliado — a aba passava a sessão inteira sem
  // atualização ao vivo.
  const [cofrePronto, setCofrePronto] = useState(false);
  // StoreContext-576: o estado ANTES do primeiro fetchConfig não pode
  // carregar o freeShippingMin de `defaultStoreConfig` (350, o limiar mais
  // caro do config) -- `mapConfig` já usa 0 (desligado) como fallback de
  // ausência, e as duas fontes têm de concordar. Sem isso, uma loja cujo
  // config bate exatamente nos defaults (ex.: teste/mock com `data: []`)
  // faz `configIgual` enxergar diferença que não existe (350 em memória x 0
  // vindo da leitura), e o app grava no DataVault um "config mudou" que
  // nunca mudou de verdade.
  const configInicial: StoreConfig = {
    ...defaultStoreConfig,
    freeShippingMin: 0,
    // Mesma razão do freeShippingMin acima (StoreContext-576): o estado
    // ANTES do primeiro fetchConfig não pode prometer uma estratégia
    // nacional que ninguém escolheu. `mapConfig` já cai no ESPELHO de
    // freeShippingMin=0 ("desligado") quando a coluna falta — as duas
    // fontes concordam.
    nationalShippingStrategy: espelhoLegado(0).estrategia,
    nationalShippingMin: espelhoLegado(0).minimo,
    nationalDiscountType: null,
    nationalDiscountValue: 0,
    nationalBenefitScope: espelhoLegado(0).alcance,
  };
  const [config, setConfig] = useState<StoreConfig>(configInicial);
  const [isLoaded, setIsLoaded] = useState(false);
  // Ver `configIndisponivel` em StoreContextType: a leitura falhou e não há
  // configuração de verdade na tela. Estado (não ref) porque as telas do
  // painel precisam redesenhar quando ele muda.
  const [configIndisponivel, setConfigIndisponivel] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const incluirProduto = useCallback((produto: Product) => {
    setProducts((atuais) =>
      atuais.some((p) => p.id === produto.id) ? atuais : [...atuais, produto],
    );
  }, []);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [catalogoErro, setCatalogoErro] = useState(false);
  const [catalogoDaRedeAplicado, setCatalogoDaRedeAplicado] = useState(false);
  const [produtoReleituraErro, setProdutoReleituraErro] = useState<
    string | null
  >(null);
  // Ver `catalogoParcial` em StoreContextType. O ref acompanha o estado para
  // quem decide fora do render (nova tentativa automática, leitura do cofre).
  const [catalogoParcial, setCatalogoParcial] = useState(false);
  const catalogoParcialRef = useRef(false);
  // Páginas que a lista parcial já baixou (a 1ª visita de loja grande) e a hora
  // da 1ª: se uma página seguinte falha, a próxima tentativa continua dali em
  // vez de recomeçar da página 1. Some quando o catálogo inteiro chega.
  const paginasJaLidasRef = useRef<
    (PaginasJaLidasDoCatalogo & { desde: number }) | null
  >(null);
  const marcarCatalogoParcial = useCallback((parcial: boolean) => {
    catalogoParcialRef.current = parcial;
    setCatalogoParcial(parcial);
  }, []);
  // Novas tentativas automáticas do catálogo (rede ruim na 1ª visita): no
  // máximo ESPERAS_DO_CATALOGO_MS.length, com espera crescente, e só se ainda
  // não há nada na tela quando a espera termina -- quem tem cópia salva no
  // aparelho já vê a loja e fica fora desta fila: a releitura dele é uma só
  // (ver `copiaSemConferencia`).
  const tentativasDoCatalogoRef = useRef(0);
  const timerDoCatalogoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const consultaDoCatalogoRef = useRef(0);
  // Última consulta MAIS NOVA que já terminou: diferente da de cima = há uma
  // em voo (a cópia do aparelho não liga `loadingProducts` para dizer isso).
  const consultaDoCatalogoEncerradaRef = useRef(0);
  // Última consulta que trouxe o catálogo de verdade.
  const consultaDoCatalogoComSucessoRef = useRef(0);
  // A releitura automática da cópia do aparelho já saiu? Um sucesso a devolve.
  const releituraDaCopiaFeitaRef = useRef(false);
  // Produtos que o TEMPO REAL tocou enquanto a consulta MAIS NOVA do catálogo
  // está em voo (id -> registro do cofre, ou `null` se foi excluído). A resposta
  // sai do servidor antes desses eventos e trocaria a lista inteira pela cópia
  // velha: o item que acabou de esgotar voltava a ter estoque. Nasce vazio a
  // cada consulta e some quando ela termina.
  const produtosTocadosNaConsultaRef = useRef<Map<
    string,
    Product | null
  > | null>(null);
  // Eventos do tempo real de produtos: por id, e os que não dizem qual produto
  // (catchUp, aviso em massa de outra aba). `relerProduto` anota os dois na
  // largada e descarta a resposta (lista e cofre) se algum subiu: o evento é
  // mais novo que a leitura dela -- a última unidade vendida voltava ao estoque.
  const eventosAoVivoPorProdutoRef = useRef(new Map<string, number>());
  const eventosAoVivoSemProdutoRef = useRef(0);
  const catalogoDaRedeAplicadoRef = useRef(false);
  const produtosNaTelaRef = useRef(0);
  const buscarProdutosRef = useRef<() => Promise<void>>(async () => {});
  const montadoRef = useRef(true);
  // Configuração da loja com rede ruim (ver ESPERAS_DA_CONFIG_MS): `resolvida`
  // é "já há configuração de verdade na tela" -- cópia do aparelho OU resposta
  // do servidor (inclusive "ainda não há linha"); `falhou`, a última consulta
  // não teve resposta (rede, servidor). Só quem falhou SEM nada na tela insiste.
  const tentativasDaConfigRef = useRef(0);
  const timerDaConfigRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const configResolvidaRef = useRef(false);
  const configFalhouRef = useRef(false);
  const geracaoDaConfigRef = useRef(0);
  // Ordem de largada das leituras da mesma geração e a última que aplicou:
  // a leitura que larga antes mas responde depois de uma mais nova é velha.
  const leiturasDaConfigRef = useRef(0);
  const leituraAplicadaDaConfigRef = useRef(0);
  const consultasDaConfigEmVooRef = useRef(0);
  const ultimaConsultaDaConfigEmRef = useRef(0);
  const buscarConfigRef = useRef<() => Promise<void>>(async () => {});
  // Geração da config para a qual já se pediu a releitura que substitui uma
  // leitura descartada (uma só por geração, mesmo com várias leituras em voo).
  const releituraPedidaNaGeracaoRef = useRef(-1);
  const limparTimerDaConfig = useCallback(() => {
    if (timerDaConfigRef.current) {
      clearTimeout(timerDaConfigRef.current);
      timerDaConfigRef.current = null;
    }
  }, []);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (timerDoCatalogoRef.current) {
        clearTimeout(timerDoCatalogoRef.current);
        timerDoCatalogoRef.current = null;
      }
      limparTimerDaConfig();
    };
  }, [limparTimerDaConfig]);

  const mapConfig = useCallback((data: any): StoreConfig => {
    const getVal = (snake: string, camel: string, fallback: any) => {
      if (data[snake] !== undefined && data[snake] !== null) return data[snake];
      if (data[camel] !== undefined && data[camel] !== null) return data[camel];
      return fallback;
    };

    // 0 aqui, NUNCA defaultStoreConfig.freeShippingMin (StoreContext-576):
    // esse default ainda carrega 350 — o limiar mais caro do config — e
    // devolvê-lo quando a coluna faltar inventaria a MESMA regra de frete
    // grátis que ninguém escolheu. `presetDoConfig(0)` já lê 0 como
    // "desligado" (src/lib/presets-de-frete-gratis.ts), a mesma semântica
    // que a RPC do pedido usa para ausência (COALESCE(...,0)) — ausência
    // aqui tem que significar desligado, como já significa lá.
    const freeMin = getVal("free_shipping_min", "freeShippingMin", 0);
    // ESPELHO LEGADO (contrato do plano 23/09): banco/config ainda sem as
    // 5 colunas nacionais (a migration 20261171000000 não rodou nesta
    // loja) devolve `undefined`/`null` nelas -- `getVal` cai no fallback,
    // que aqui é a MESMA conta que a migration faria a partir do
    // freeShippingMin ATUAL (nunca dos 350 do defaultStoreConfig: mesma
    // razão da nota StoreContext-576 acima). Loja já migrada: os 5
    // `getVal` abaixo leem a coluna de verdade, e este espelho não é usado.
    const espelho = espelhoLegado(Number(freeMin));
    const shipFee = getVal(
      "shipping_fee",
      "shippingFee",
      defaultStoreConfig.shippingFee,
    );
    const localFee = getVal(
      "local_delivery_fee",
      "localDeliveryFee",
      defaultStoreConfig.localDeliveryFee,
    );
    const storeName = getVal("store_name", "storeName", undefined);

    return {
      freeShippingMin: Number(freeMin),
      freeShippingCardStyle:
        getVal(
          "free_shipping_card_style",
          "freeShippingCardStyle",
          "completo",
        ) === "compacto"
          ? "compacto"
          : "completo",
      shippingFee: Number(shipFee),
      whatsappNumber: getVal(
        "whatsapp_number",
        "whatsappNumber",
        defaultStoreConfig.whatsappNumber,
      ),
      shareText: componhaShareText(
        getVal("share_text", "shareText", defaultStoreConfig.shareText),
        storeName,
      ),
      businessHours: getVal(
        "business_hours",
        "businessHours",
        defaultStoreConfig.businessHours,
      ),
      enableReviews: getVal(
        "enable_reviews",
        "enableReviews",
        defaultStoreConfig.enableReviews,
      ),
      enableCoupons: getVal(
        "enable_coupons",
        "enableCoupons",
        defaultStoreConfig.enableCoupons,
      ),
      logoUrl: getVal("logo_url", "logoUrl", undefined),
      primaryColor: getVal("primary_color", "primaryColor", undefined),
      secondaryColor:
        data.secondary_color !== undefined
          ? data.secondary_color
          : data.secondaryColor,
      accentColor:
        data.accent_color !== undefined ? data.accent_color : data.accentColor,
      brandingAssets:
        data.branding_assets !== undefined
          ? data.branding_assets
          : data.brandingAssets,
      themeMode: getVal(
        "theme_mode",
        "themeMode",
        defaultStoreConfig.themeMode,
      ),
      realTimeSalesAlerts: getVal(
        "real_time_sales_alerts",
        "realTimeSalesAlerts",
        defaultStoreConfig.realTimeSalesAlerts,
      ),
      pushMarketingEnabled: getVal(
        "push_marketing_enabled",
        "pushMarketingEnabled",
        defaultStoreConfig.pushMarketingEnabled,
      ),
      minAppVersion: getVal("min_app_version", "minAppVersion", undefined),
      storeName,
      storeCity: getVal("store_city", "storeCity", undefined),
      storeState: getVal("store_state", "storeState", undefined),
      // 20261167000000: endereço e descrição da página Sobre a Loja.
      storeAddress: getVal("store_address", "storeAddress", undefined),
      storeDescription: getVal(
        "store_description",
        "storeDescription",
        undefined,
      ),
      // 20261239000000: quem é a loja (opcional; ausente = a loja não disse).
      storeLegalName: getVal("store_legal_name", "storeLegalName", undefined),
      storeLegalDocument: getVal(
        "store_legal_document",
        "storeLegalDocument",
        undefined,
      ),
      storeSupportEmail: getVal(
        "store_support_email",
        "storeSupportEmail",
        undefined,
      ),
      originCep: getVal("origin_cep", "originCep", undefined),
      shippingProvider: getVal(
        "shipping_provider",
        "shippingProvider",
        defaultStoreConfig.shippingProvider,
      ),
      enabledShippingMethods: getVal(
        "enabled_shipping_methods",
        "enabledShippingMethods",
        defaultStoreConfig.enabledShippingMethods,
      ),
      shippingCoverage: getVal(
        "shipping_coverage",
        "shippingCoverage",
        defaultStoreConfig.shippingCoverage,
      ),
      localDeliveryFee: Number(localFee),
      // "Como entrego na minha cidade" (16/10/2026): coluna ausente (banco
      // sem a migration), nula ou inválida lê como o padrão de hoje —
      // entrega ligada, 1 dia. Os dois normalizadores são a fonte única
      // dessa leitura (a mesma que o carimbo do cache de frete usa).
      localDeliveryEnabled: entregaPropriaLigada(
        getVal(
          "local_delivery_enabled",
          "localDeliveryEnabled",
          defaultStoreConfig.localDeliveryEnabled,
        ),
      ),
      localDeliveryDays: diasDaEntregaPropria(
        getVal(
          "local_delivery_days",
          "localDeliveryDays",
          defaultStoreConfig.localDeliveryDays,
        ),
      ),
      localCepRange: getVal(
        "local_cep_range",
        "localCepRange",
        defaultStoreConfig.localCepRange,
      ),
      homeSections: getVal(
        "home_sections",
        "homeSections",
        defaultStoreConfig.homeSections,
      ),
      nationalShippingStrategy: getVal(
        "national_shipping_strategy",
        "nationalShippingStrategy",
        espelho.estrategia,
      ),
      nationalShippingMin: Number(
        getVal("national_shipping_min", "nationalShippingMin", espelho.minimo),
      ),
      nationalDiscountType: getVal(
        "national_discount_type",
        "nationalDiscountType",
        null,
      ),
      nationalDiscountValue: Number(
        getVal("national_discount_value", "nationalDiscountValue", 0),
      ),
      nationalBenefitScope: getVal(
        "national_benefit_scope",
        "nationalBenefitScope",
        espelho.alcance,
      ),
      // 20261174000000: ausente/inválido no dado lido (loja sem a coluna
      // ainda, ou linha corrompida) cai no default — as três formas, MESMO
      // comportamento de hoje. `formasPagamentoNaEntregaValidas` é a
      // fonte única dessa normalização (compartilhada com o checkout).
      formasPagamentoEntrega: formasPagamentoNaEntregaValidas(
        getVal(
          "formas_pagamento_entrega",
          "formasPagamentoEntrega",
          defaultStoreConfig.formasPagamentoEntrega,
        ),
      ),
      ...lerConfirmacao(
        "entregaConfirmada",
        data.entrega_confirmada_em,
        data.entregaConfirmada,
      ),
      ...lerConfirmacao(
        "pagamentoConfirmado",
        data.pagamento_confirmado_em,
        data.pagamentoConfirmado,
      ),
      // 20261655000000: o que a loja oferece agora (entrega na cidade e pagar na
      // entrega). Vitrine: os booleanos da leitura publica; painel: as datas.
      // Ausente (banco atrasado) nem entra, e ausencia le como liberado.
      ...liberacoesDaLinha(data),
      ...pagamentoPublicoDaLinha(data),
    };
  }, []);

  // ── DataVault: Load config from IDB on mount (instant, <5ms) ──
  useEffect(() => {
    let cancelled = false;
    const loadFromVault = async () => {
      try {
        const vault = await DataVault.init();
        vaultRef.current = vault;
        // A marca vem AQUI, junto com o cofre em mãos: as leituras abaixo
        // podem lançar, e um erro delas não desfaz o cofre (por isso o `catch`
        // não mexe nesta marca). Já um erro do próprio `DataVault.init()`
        // acontece sem cofre nenhum — e ali ela continua falsa, que é o certo:
        // sem cofre, sem motor de tempo real.
        if (!cancelled) {
          setCofrePronto(true);
        }

        // Caça 4 (A1): versões antigas gravavam os cupons da loja (código,
        // valor, limite) na gaveta `coupons`, que nada lê e nada mais grava.
        // Aparelho que já tinha saído antes da atualização guardaria os
        // códigos para sempre: esvazia na abertura. Disparar-e-esquecer e
        // blindado contra lançamento síncrono (dublê/cofre sem o método): uma
        // falha aqui não pode cair no `catch` abaixo, que purga TODAS as gavetas.
        void Promise.resolve()
          .then(() => vault.clear("coupons"))
          .catch(() => {});

        // Load config from IDB
        const cachedConfig = await vault.getById<any>(
          "store_config",
          "singleton",
        );
        if (cachedConfig && !cancelled) {
          // Já há configuração na tela: a rede ruim não deixa a loja "pelada".
          configResolvidaRef.current = true;
          setConfigIndisponivel(false);
          const {
            id: _id,
            pagamentoOnline: _pagamentoOnline,
            mpPublicKey: _mpPublicKey,
            ...configData
          } = cachedConfig;
          // Passa por mapConfig (aceita camelCase) para completar padrões.
          const merged = semPagamentoPublico(mapConfig(configData));
          setConfig(merged);
          setIsLoaded(true);
          // Apply branding immediately — também pela REGRA (dono único): o
          // cache pode carregar config sem cor (ou o lojista escolheu preto,
          // que é real e passa). Nada aplica valor cru por fora daqui.
          const corCache = corPrimariaEfetiva(merged);
          if (corCache) {
            aplicarCorDaLoja(corCache);
          }
          // ADMIN-100 (#102): a classe `dark` (e o atributo `data-theme-mode`)
          // NÃO é mexida aqui. App.tsx é o único dono — ele decide com base em
          // `currentView` (admin força escuro) e `config.themeMode` (loja
          // segue o que o lojista configurou). Duas mãos na mesma classe era
          // exatamente o que fazia o admin virar tema claro no meio da
          // sessão ao salvar a cor primária: este efeito disparava (a
          // primaryColor mudou), recalculava com base só no themeMode e
          // desfazia o "dark" que o App já tinha colocado por estar em rota
          // de admin.
        }

        // Load products from IDB
        const cachedProducts = await vault.getAll<Product>("products");
        // O cofre pode terminar depois da rede: nunca devolver preço/estoque
        // antigos à vitrine. Consulta pendente ou falha ainda permite o cache.
        if (
          cachedProducts.length > 0 &&
          !cancelled &&
          !catalogoDaRedeAplicadoRef.current
        ) {
          // O cofre guarda catálogo INTEIRO: vale mais que a 1ª página da
          // rede, se ela chegou antes, e a 1ª página não o troca depois
          // (o ref é lido por ela antes do efeito que o acompanha rodar).
          produtosNaTelaRef.current = cachedProducts.length;
          catalogoParcialRef.current = false;
          paginasJaLidasRef.current = null;
          setCatalogoParcial(false);
          setProducts(cachedProducts);
          setLoadingProducts(false);
        }
      } catch (err) {
        console.error(
          "[StoreContext] DataVault load failed, purging cache stores and fetching from network:",
          err,
        );
        try {
          const vault = await DataVault.init();
          if (vault) {
            const stores: import("@/lib/dataVault").StoreName[] = [
              "products",
              "categories",
              "banners",
              "store_config",
              "coupons",
              "product_variants",
              "_meta",
            ];
            await Promise.all(
              stores.map((s) => vault.clear(s).catch(() => {})),
            );
          }
        } catch (clearErr) {
          console.error(
            "[StoreContext] Failed to clear DataVault stores:",
            clearErr,
          );
        }
        // Fallback to let UI load from network instead of hanging on loader
        if (!cancelled) {
          setIsLoaded(true);
        }
      }
    };
    loadFromVault();
    return () => {
      cancelled = true;
    };
  }, [mapConfig]);

  const applyBranding = useCallback((primaryColor?: string | null) => {
    if (primaryColor) {
      aplicarCorDaLoja(primaryColor);
    }
  }, []);

  // ADMIN-100 (#102): só a cor primária é aplicada aqui. A classe `dark` e o
  // atributo `data-theme-mode` são dono único do App.tsx (ver comentário no
  // efeito de loadFromVault acima) — App.tsx já reage a `config.themeMode`
  // pelo mesmo contexto, então remover a duplicata aqui não deixa nenhum
  // dos três valores de themeMode (light/dark/glass) sem quem aplique.
  //
  // CONTRATO DE COR — precedência: o branding do build (applyBranding em
  // main.tsx) é a semente anti-flash no :root; o primary_color do BANCO vence
  // quando a config chega OU muda — e vence SEMPRE pela regra de
  // corPrimariaEfetiva, em TODOS os caminhos (cache, fetch, updateConfig,
  // realtime). Sentinela de "sem valor" é AUSÊNCIA: sem primary_color nem no
  // default nem gravado pelo app, ausente = fica a semente do build; um valor
  // presente é sempre real, inclusive #000000 (preto é escolha legítima).
  // Este efeito garante a re-aplicação em qualquer mudança posterior.
  useEffect(() => {
    // Regra mora em corPrimariaEfetiva — dono único (o meta theme-color do
    // App.tsx consulta o mesmo lugar).
    const cor = corPrimariaEfetiva(config);
    if (cor) applyBranding(cor);
    // `config` inteiro não entra de propósito: a única entrada reativa da
    // regra é `config.primaryColor` (a comparação com o default é contra
    // constante estável). A regra não enxerga dentro da helper.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.primaryColor, applyBranding]);

  // Laudo 0109 (P-5): a comparação que o fetchConfig já fazia (isIdentical),
  // extraída para reuso no listener de realtime — MESMA semântica: chave a
  // chave com `===`, o array enabledShippingMethods comparado item a item e
  // homeSections POR VALOR (ressalva da revisão adversária: é array de
  // OBJETOS e o round-trip do jsonb troca a referência a cada eco — pela
  // guarda por `===` a loja com vitrines salvas re-renderizava igual).
  const configIgual = useCallback(
    (a: StoreConfig, b: StoreConfig): boolean =>
      Object.keys(a).every((k) => {
        if (k === "enabledShippingMethods" || k === "formasPagamentoEntrega") {
          const arrA = a[k] || [];
          const arrB = b[k] || [];
          if (arrA.length !== arrB.length) return false;
          return arrA.every((v, i) => v === arrB[i]);
        }
        if (k === "brandingAssets") {
          return brandingAssetsIguais(a.brandingAssets, b.brandingAssets);
        }
        if (k === "homeSections") {
          if (Array.isArray(a[k]) && Array.isArray(b[k])) {
            return homeSectionsForamGravadas(a[k], b[k]);
          }
          return (a as any)[k] === (b as any)[k];
        }
        return (a as any)[k] === (b as any)[k];
      }),
    [],
  );

  const fetchConfig = useCallback(async () => {
    const geracao = geracaoDaConfigRef.current;
    const ordem = ++leiturasDaConfigRef.current;
    // Esta leitura foi ultrapassada por uma escrita confirmada: o que ela
    // trouxe é velho, mas os campos que a escrita NÃO tocou (endereço, formas
    // de pagamento...) só se corrigem relendo — uma releitura por geração.
    const pedirReleituraDaGeracaoNova = () => {
      if (releituraPedidaNaGeracaoRef.current === geracaoDaConfigRef.current) {
        return;
      }
      releituraPedidaNaGeracaoRef.current = geracaoDaConfigRef.current;
      void buscarConfigRef.current();
    };
    consultasDaConfigEmVooRef.current += 1;
    ultimaConsultaDaConfigEmRef.current = Date.now();
    // Sem resposta do servidor (rede, servidor fora): é o único caso em que a
    // loja insiste. Resposta de verdade -- inclusive "ainda não há linha" --
    // encerra a história.
    let semResposta = false;
    try {
      const tableSource = isAdmin ? "store_config" : "v_store_config";
      // O prazo só limita a ESPERA: a resposta que chegar depois dele não tem
      // mais quem a leia (a corrida já terminou), então nunca sobrescreve uma
      // configuração mais nova trazida pela nova tentativa.
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase
            .from(tableSource as any)
            .select("*")
            .single(),
        ) as Promise<{ data: any; error: any }>,
        PRAZO_DA_LEITURA_DA_CONFIG_MS,
        () => erroDeConsultaSemResposta(),
      );

      // Uma escrita confirmada torna esta leitura anterior ultrapassada.
      if (geracao !== geracaoDaConfigRef.current) {
        pedirReleituraDaGeracaoNova();
        return;
      }
      if (error) {
        console.error("[StoreContext] Config fetch error:", error);
        // PGRST116 = "nenhuma linha": o servidor respondeu.
        if (error.code === "PGRST116") {
          // Admin só encerra a recuperação quando a inicialização responder.
          if (!isAdmin) configResolvidaRef.current = true;
        } else semResposta = true;
        if (isAdmin && error.code === "PGRST116") {
          // Initialize if missing (admin only)
          const dbInsert = {
            id: 1,
            // 0 (desligado), NUNCA 350 (StoreContext-576): a loja nova não
            // escolheu regra nenhuma de frete grátis, e semear o limiar mais
            // caro do config fazia o carrinho anunciar "Acima de R$ 350" e a
            // RPC do pedido zerar o frete de verdade sem o lojista ter
            // ligado nada. `presetDoConfig(0)` já lê "desligado" e é a mesma
            // sentinela de ausência que a RPC usa (COALESCE(...,0)).
            free_shipping_min: 0,
            shipping_fee: 15,
            // Laudo 31/08 (menor E): a semente gravava "" (o default do
            // front) em whatsapp_number/business_hours — uma SEGUNDA
            // representação de "a loja não disse", ao lado do NULL que a
            // 20261033000000 plantou no banco. NULL aqui: nasce sem número
            // e sem horário de verdade, do jeito que a leitura já entende.
            whatsapp_number: defaultStoreConfig.whatsappNumber || null,
            share_text: defaultStoreConfig.shareText,
            business_hours: defaultStoreConfig.businessHours || null,
            enable_reviews: defaultStoreConfig.enableReviews,
            enable_coupons: defaultStoreConfig.enableCoupons,
            // NULL EXPLÍCITO: a coluna tem DEFAULT '#000000' no banco
            // (baseline_do_schema_vivo, seção store_config) — omitir o campo
            // fazia o POSTGRES gravar preto calado, e na regra nova preto é
            // preto de verdade: a loja de marca colorida renderizaria PRETA
            // por cima da cor do build. NULL vence o DEFAULT da coluna: a
            // linha nasce SEM cor, e ausente quer dizer ausente.
            primary_color: null,
            theme_mode: defaultStoreConfig.themeMode,
            real_time_sales_alerts: defaultStoreConfig.realTimeSalesAlerts,
            push_marketing_enabled: defaultStoreConfig.pushMarketingEnabled,
            shipping_provider: defaultStoreConfig.shippingProvider,
            enabled_shipping_methods: defaultStoreConfig.enabledShippingMethods,
            shipping_coverage: defaultStoreConfig.shippingCoverage,
            local_delivery_fee: defaultStoreConfig.localDeliveryFee,
            local_cep_range: defaultStoreConfig.localCepRange,
            home_sections: defaultStoreConfig.homeSections,
          };

          const { data: newData, error: insertError } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("store_config")
                .insert([dbInsert as any])
                .select()
                .single(),
            ),
            PRAZO_DE_SALVAR_A_CONFIG_MS,
            () => erroDeConsultaSemResposta(),
          );

          if (geracao !== geracaoDaConfigRef.current) {
            pedirReleituraDaGeracaoNova();
            return;
          }
          configResolvidaRef.current = true;
          if (!insertError && newData) {
            const mapped = mapConfig(newData);
            if (montadoRef.current) {
              atualizarPagamentoDaLojaPeloBanco(mapped);
            }
            setConfig((prev) => {
              if (geracao !== geracaoDaConfigRef.current) return prev;
              if (configIgual(mapped, prev)) return prev;
              vaultRef.current
                ?.put("store_config", {
                  id: "singleton",
                  ...semPagamentoPublico(mapped),
                })
                .catch(() => {});
              return mapped;
            });
            applyBranding(corPrimariaEfetiva(mapped));
          }
        }
      } else if (data && ordem >= leituraAplicadaDaConfigRef.current) {
        leituraAplicadaDaConfigRef.current = ordem;
        const mapped = mapConfig(data);
        if (montadoRef.current) {
          atualizarPagamentoDaLojaPeloBanco(mapped);
        }
        setConfig((prev) => {
          if (geracao !== geracaoDaConfigRef.current) return prev;
          if (configIgual(mapped, prev)) return prev;
          // Sempre pelo singleton: após um onversionchange (outra aba subiu a
          // versão) a conexão que vaultRef segurava está FECHADA — init()
          // devolve a viva/reaberta. Erro LOGADO: escrita engolida calada é
          // como o cache offline morreu invisível (defeito confirmado na
          // revisão cruzada 20260825-1050).
          DataVault.init()
            .then((vault) => {
              if (geracao !== geracaoDaConfigRef.current) return;
              return vault.put("store_config", {
                id: "singleton",
                ...semPagamentoPublico(mapped),
              });
            })
            .catch((err) =>
              console.warn(
                "[StoreContext] config não gravada no cache offline:",
                err,
              ),
            );
          return mapped;
        });
        applyBranding(corPrimariaEfetiva(mapped));
        configResolvidaRef.current = true;
        // Carimbo de "config lida da REDE agora" -- só aqui, nunca pela cópia
        // do aparelho nem na falha. A rodada inicial do motor (visitante e
        // cliente) só pula se produtos E config foram carimbados há < 60 s:
        // com a config falhando no boot e a cópia antiga na tela, ninguém aqui
        // tenta de novo, e é aquela rodada que a relê. Fora do `setConfig`
        // (vale também quando a resposta é igual à tela e nada se regrava).
        DataVault.init()
          .then((vault) => {
            if (geracao !== geracaoDaConfigRef.current) return;
            return vault.setLastSync("store_config");
          })
          .catch((err) =>
            console.warn(
              "[StoreContext] carimbo da config não gravado no cofre:",
              err,
            ),
          );
      }
    } catch (err) {
      if (geracao !== geracaoDaConfigRef.current) {
        pedirReleituraDaGeracaoNova();
        return;
      }
      console.error("[StoreContext] Config error:", err);
      semResposta = true;
    } finally {
      consultasDaConfigEmVooRef.current -= 1;
      setIsLoaded(true);
    }

    configFalhouRef.current = semResposta;
    // Sem resposta E sem nada de verdade na tela (a cópia do aparelho e a
    // resposta de uma consulta anterior já marcaram `configResolvidaRef`): é o
    // único caso em que a config de fábrica não pode ser lida como "a lojista
    // não preencheu".
    setConfigIndisponivel(semResposta && !configResolvidaRef.current);
    if (!semResposta) {
      tentativasDaConfigRef.current = 0;
      limparTimerDaConfig();
      return;
    }
    // Falhou e não há nada na tela (nem cópia do aparelho): agenda a próxima
    // tentativa, uma só por vez.
    const espera = ESPERAS_DA_CONFIG_MS.at(tentativasDaConfigRef.current);
    if (
      espera !== undefined &&
      montadoRef.current &&
      !configResolvidaRef.current &&
      !timerDaConfigRef.current
    ) {
      tentativasDaConfigRef.current += 1;
      timerDaConfigRef.current = setTimeout(() => {
        timerDaConfigRef.current = null;
        // Chegou configuração nesse meio-tempo (cópia salva, outra consulta).
        if (configResolvidaRef.current) return;
        if (consultasDaConfigEmVooRef.current > 0) return;
        void buscarConfigRef.current();
      }, espera);
    }
  }, [isAdmin, mapConfig, applyBranding, configIgual, limparTimerDaConfig]);

  useEffect(() => {
    buscarConfigRef.current = fetchConfig;
  }, [fetchConfig]);

  // A rede voltou ou a aba voltou a ficar visível, e a configuração da loja
  // ainda não chegou: tenta já, com fôlego novo -- mas só uma consulta por vez
  // e no máximo uma a cada poucos segundos.
  useEffect(() => {
    const retomar = () => {
      if (!configFalhouRef.current || configResolvidaRef.current) return;
      if (document.visibilityState === "hidden") return;
      if (consultasDaConfigEmVooRef.current > 0) return;
      if (
        Date.now() - ultimaConsultaDaConfigEmRef.current <
        MINIMO_ENTRE_RETOMADAS_DA_CONFIG_MS
      ) {
        return;
      }
      limparTimerDaConfig();
      tentativasDaConfigRef.current = 0;
      void buscarConfigRef.current();
    };
    window.addEventListener("online", retomar);
    document.addEventListener("visibilitychange", retomar);
    return () => {
      window.removeEventListener("online", retomar);
      document.removeEventListener("visibilitychange", retomar);
    };
  }, [limparTimerDaConfig]);

  // Só o lojista (papel já confirmado, sessão carregada) troca de fonte: a
  // busca só se repete quando ESTE valor muda. Cliente comum lê a mesma
  // consulta pública antes e depois de o `loading` virar falso.
  const usaFontePainel = isAdmin && !loading;

  const buscarProdutos = useCallback(async () => {
    // Stale-While-Revalidate: IDB data already loaded in mount effect.
    // This function always fetches fresh data from Supabase (background revalidation).

    // Só a consulta MAIS RECENTE pode alterar o catálogo, o cache e os avisos:
    // o efeito de montagem consulta de novo quando o lojista troca de fonte.
    const minhaConsulta = ++consultaDoCatalogoRef.current;
    const aindaVale = () => minhaConsulta === consultaDoCatalogoRef.current;
    const tocadosNoVoo = new Map<string, Product | null>();
    produtosTocadosNaConsultaRef.current = tocadosNoVoo;
    // Avisa o motor de sincronização que o catálogo está a caminho: a rodada
    // dele espera o cofre receber esta gravação em vez de achá-lo vazio e
    // baixar tudo de novo (src/lib/deposito-do-catalogo.ts). TEM de fechar em
    // todo desfecho -- sucesso (depois da gravação), falha, consulta superada.
    const fecharCatalogoEmVoo = abrirCatalogoEmVoo();
    let gravacaoDoCofreEmCurso = false;
    // O que o tempo real tocou durante a consulta vale mais que a resposta
    // (tirada do servidor antes do evento) -- na tela e no cofre offline.
    const comOQueOTempoRealTocou = (lista: Product[]): Product[] =>
      mesclarTocadosNoVoo(lista, tocadosNoVoo);
    // 1ª VISITA DE LOJA GRANDE (01/12/2026): com a tela vazia, a 1ª página
    // aparece assim que chega -- antes a cliente esperava TODAS as páginas
    // (até dezenas de segundos no 3G). É lista PARCIAL: `loadingProducts`
    // segue ligado, o cofre só é gravado com o catálogo inteiro (abaixo) e o
    // registro do catálogo em voo continua aberto. A página vem na mesma
    // ordem do catálogo, então o que ela mostra é o começo exato da lista
    // final: quando o resto chega, nada que já estava na tela muda de ordem.
    // Só a fonte pública (a do painel traz contagens da lojista) e só com a
    // tela vazia: quem tem cópia no aparelho já vê a loja inteira.
    const mostrarPrimeiraPagina = (linhasDaPagina: any[]) => {
      if (!aindaVale() || produtosNaTelaRef.current > 0) return;
      const pagina = comOQueOTempoRealTocou(
        semLinhasRepetidas(linhasDaPagina).map((item: any) =>
          mapProductFromDB(item),
        ),
      );
      marcarCatalogoParcial(true);
      setLoadingProducts(true);
      setProducts((prev) => (prev.length > 0 ? prev : pagina));
    };
    // RETOMADA (02/12/2026): lista parcial na tela + páginas já baixadas
    // (fonte pública) = continua da última chave lida, com o "carregando" de
    // volta (a faixa da vitrine vira "Tentando de novo"). Passou da validade,
    // ou a fonte é a do painel: recomeça da página 1.
    let jaLidas = usaFontePainel ? null : paginasJaLidasRef.current;
    if (
      !catalogoParcialRef.current ||
      (jaLidas && Date.now() - jaLidas.desde > VALIDADE_DAS_PAGINAS_JA_LIDAS_MS)
    ) {
      jaLidas = null;
    }
    if (!jaLidas) paginasJaLidasRef.current = null;
    if (!usaFontePainel && catalogoParcialRef.current) {
      setLoadingProducts(true);
    }
    const retomada = usaFontePainel
      ? undefined
      : {
          de: jaLidas,
          guardar: (progresso: PaginasJaLidasDoCatalogo) => {
            if (
              !aindaVale() ||
              (!catalogoParcialRef.current && produtosNaTelaRef.current > 0)
            ) {
              return;
            }
            paginasJaLidasRef.current = {
              ...progresso,
              linhas: [...progresso.linhas],
              desde: paginasJaLidasRef.current?.desde ?? Date.now(),
            };
          },
        };
    try {
      let data: any[] | null = null;
      let error: any = null;

      // Only query admin view if admin is verified and auth is not loading
      if (usaFontePainel) {
        // `id` desempata produtos cadastrados no mesmo instante: sem ele a
        // ordem entre duas páginas não é garantida e linha repete ou some.
        const res = await lerCatalogoEmPaginas((depoisDe, tamanho) => {
          const consulta = supabase
            .from("vw_produtos_admin")
            .select("*, product_variants(*)")
            .is("deleted_at", null);
          return (
            depoisDe ? consulta.or(filtroDepoisDaChave(depoisDe)) : consulta
          )
            .order("data_cadastro", { ascending: false })
            .order("id", { ascending: true })
            .limit(tamanho);
        }, aindaVale);
        data = res.data;
        error = res.error;
      }

      // Fallback to public view if not admin or if admin query failed (e.g., PGRST205 or unauthenticated)
      if (!usaFontePainel || error) {
        const publicRes = await lerCatalogoEmPaginas(
          (depoisDe, tamanho) => {
            const consulta = supabase
              .from("vw_produtos_public")
              .select("*, product_variants(*)");
            return (
              depoisDe ? consulta.or(filtroDepoisDaChave(depoisDe)) : consulta
            )
              .order("data_cadastro", { ascending: false })
              .order("id", { ascending: true })
              .limit(tamanho);
          },
          aindaVale,
          usaFontePainel ? undefined : mostrarPrimeiraPagina,
          retomada,
        );

        if (publicRes.error && error) {
          throw error;
        }

        if (publicRes.data) {
          data = publicRes.data;
          error = null;
        } else if (publicRes.error) {
          // Para um cliente comum a consulta de admin nem roda, então `error`
          // era SEMPRE nulo aqui: `publicRes.error && error` dava falso, nada
          // era lançado, e a falha de rede seguia como se fosse "a loja não
          // tem produto". Guardar a falha da pública é o que faz o `throw`
          // abaixo acontecer. (Quando a de admin também falhou, o `throw` de
          // cima já levou o erro dela — este ramo nem é alcançado.)
          error = publicRes.error;
        }
      }

      if (minhaConsulta !== consultaDoCatalogoRef.current) return;
      if (error) throw error;

      // SÓ UMA RESPOSTA DE VERDADE SUBSTITUI O CATÁLOGO.
      // `data` nulo aqui não é vitrine vazia: é ausência de resposta (a
      // consulta de admin voltou sem dado e sem erro, e a pública nem chegou a
      // rodar). Seguir daqui trocaria o catálogo
      // — inclusive o que veio do cache offline e já está na tela — por lista
      // vazia. Lançar manda para o `catch`, que só registra: o cliente
      // continua vendo os produtos que já estavam lá.
      if (!data) {
        throw new Error("consulta de produtos voltou sem dados e sem erro");
      }

      // Resposta de verdade (lista vazia inclusive): a falha acabou.
      tentativasDoCatalogoRef.current = 0;
      releituraDaCopiaFeitaRef.current = false;
      consultaDoCatalogoComSucessoRef.current = minhaConsulta;
      paginasJaLidasRef.current = null;
      if (timerDoCatalogoRef.current) {
        clearTimeout(timerDoCatalogoRef.current);
        timerDoCatalogoRef.current = null;
      }
      setCatalogoErro(false);
      setProdutoReleituraErro(null);

      const mapped = comOQueOTempoRealTocou(
        (data as any[]).map((item: any) => mapProductFromDB(item)),
      );
      produtosTocadosNaConsultaRef.current = null;

      catalogoDaRedeAplicadoRef.current = true;
      setCatalogoDaRedeAplicado(true);
      marcarCatalogoParcial(false);
      setProducts((prev) => {
        if (minhaConsulta !== consultaDoCatalogoRef.current) return prev;
        if (catalogoIgual(prev, mapped)) return prev;
        return mapped;
      });
      // Todo sucesso substitui o cache, inclusive vazio ou igual à tela:
      // a gravação anterior pode ter sido descartada por uma consulta nova.
      // Erros de consulta nunca chegam a esta gravação.
      // Pelo singleton e com erro logado — mesma regra dos puts de config
      // (revisão 20260825-1050): conexão fechada por upgrade de outra aba
      // reabre no init(), e falha de escrita não pode ser silêncio.
      // A gravação NÃO é aguardada aqui (o splash depende do `finally` abaixo):
      // quem fecha o registro do catálogo em voo é o fim dela.
      gravacaoDoCofreEmCurso = true;
      DataVault.init()
        .then(async (vault) => {
          if (minhaConsulta !== consultaDoCatalogoRef.current) return;
          await vault.replaceAll("products", mapped);
          if (minhaConsulta === consultaDoCatalogoRef.current) {
            await vault.setLastSync("products");
          }
        })
        .catch((err) =>
          console.warn(
            "[StoreContext] produtos não gravados no cache offline:",
            err,
          ),
        )
        .finally(fecharCatalogoEmVoo);
    } catch (err) {
      console.error("[StoreContext] Products fetch error:", err);
      if (minhaConsulta === consultaDoCatalogoRef.current) {
        if (!catalogoParcialRef.current) {
          paginasJaLidasRef.current = null;
        }
        // A vitrine precisa saber que FALHOU -- sem isto, lista vazia + sem
        // "carregando" é indistinguível de "a loja não tem produto".
        setCatalogoErro(true);
        const espera = ESPERAS_DO_CATALOGO_MS[tentativasDoCatalogoRef.current];
        if (
          espera !== undefined &&
          montadoRef.current &&
          !timerDoCatalogoRef.current
        ) {
          tentativasDoCatalogoRef.current += 1;
          timerDoCatalogoRef.current = setTimeout(() => {
            timerDoCatalogoRef.current = null;
            // Cópia salva chegou nesse meio-tempo: não há o que insistir.
            // A 1ª página sozinha (lista parcial) não é cópia: insiste.
            if (produtosNaTelaRef.current > 0 && !catalogoParcialRef.current) {
              return;
            }
            void buscarProdutosRef.current();
          }, espera);
        }
      }
    } finally {
      // Sucesso: quem fecha é o fim da gravação no cofre. Qualquer outro
      // desfecho (falha, consulta superada, lançou) fecha agora.
      if (!gravacaoDoCofreEmCurso) fecharCatalogoEmVoo();
      if (produtosTocadosNaConsultaRef.current === tocadosNoVoo) {
        produtosTocadosNaConsultaRef.current = null;
      }
      if (minhaConsulta === consultaDoCatalogoRef.current) {
        consultaDoCatalogoEncerradaRef.current = minhaConsulta;
        setLoadingProducts(false);
      }
    }
  }, [usaFontePainel, marcarCatalogoParcial]);

  useEffect(() => {
    buscarProdutosRef.current = buscarProdutos;
  }, [buscarProdutos]);
  useEffect(() => {
    produtosNaTelaRef.current = products.length;
  }, [products]);

  // Porta pública (efeito de montagem, `refresh`, "Tentar de novo" da vitrine,
  // useProducts): consulta na hora e devolve o fôlego das tentativas
  // automáticas. As automáticas chamam `buscarProdutos` direto, sem zerar.
  const fetchProducts = useCallback(async () => {
    tentativasDoCatalogoRef.current = 0;
    if (timerDoCatalogoRef.current) {
      clearTimeout(timerDoCatalogoRef.current);
      timerDoCatalogoRef.current = null;
    }
    await buscarProdutos();
  }, [buscarProdutos]);

  // CÓPIA SEM CONFERÊNCIA (12/12/2026): há catálogo na tela e a consulta
  // falhou (servidor que não responde, com o aparelho "com internet"). A tela
  // avisa (HomeView) e aqui sai UMA releitura moderada. Por efeito, e não no
  // `catch`, porque a cópia do cofre pode chegar DEPOIS da falha.
  const copiaSemConferencia =
    catalogoErro && !catalogoParcial && products.length > 0;
  useEffect(() => {
    if (!copiaSemConferencia || releituraDaCopiaFeitaRef.current) return;
    const relogio = setTimeout(() => {
      // Consulta em voo responde sozinha; sem internet, o `online` cuida.
      if (
        consultaDoCatalogoEncerradaRef.current !==
          consultaDoCatalogoRef.current ||
        navigator.onLine === false
      ) {
        return;
      }
      releituraDaCopiaFeitaRef.current = true;
      void buscarProdutosRef.current();
    }, ESPERA_DA_RELEITURA_DA_COPIA_MS);
    return () => clearTimeout(relogio);
  }, [copiaSemConferencia]);

  // Rede que VOLTA com a lista incompleta (1ª página na tela e uma página
  // seguinte falhou: retoma de onde parou) ou com a cópia sem conferência:
  // consulta sozinha, uma vez por volta. O ouvinte só existe nesses estados, e
  // com uma consulta em voo o evento não faz nada. Evento direto, e não
  // `useOnlineStatus`, que liga uma sonda de latência (mesma escolha de
  // `useRecomendacoesDeProduto`).
  const listaIncompletaSemConsulta =
    catalogoParcial && catalogoErro && !loadingProducts;
  const releNaVoltaDaRede = listaIncompletaSemConsulta || copiaSemConferencia;
  useEffect(() => {
    if (!releNaVoltaDaRede) return;
    const aoVoltarARede = () => {
      if (
        consultaDoCatalogoEncerradaRef.current !== consultaDoCatalogoRef.current
      ) {
        return;
      }
      void fetchProducts();
    };
    window.addEventListener("online", aoVoltarARede);
    return () => window.removeEventListener("online", aoVoltarARede);
  }, [releNaVoltaDaRede, fetchProducts]);

  const relerProduto = useCallback(
    async (id: string) => {
      // Uma releitura do catálogo inteiro que LARGUE depois desta é mais nova
      // (ou tão nova quanto): a resposta desta, então, não vale mais.
      const consultaNaPartida = consultaDoCatalogoRef.current;
      const eventosDoProdutoNaPartida =
        eventosAoVivoPorProdutoRef.current.get(id) ?? 0;
      const eventosSemProdutoNaPartida = eventosAoVivoSemProdutoRef.current;
      const tempoRealPassouNaFrente = () =>
        (eventosAoVivoPorProdutoRef.current.get(id) ?? 0) !==
          eventosDoProdutoNaPartida ||
        eventosAoVivoSemProdutoRef.current !== eventosSemProdutoNaPartida;
      let redeConfirmada = false;
      try {
        // A MESMA fonte do catálogo: a lojista vê os pausados (fonte do
        // painel, sem os excluídos); a cliente, só os à venda.
        const consulta = usaFontePainel
          ? supabase
              .from("vw_produtos_admin")
              .select("*, product_variants(*)")
              .is("deleted_at", null)
              .eq("id", id)
          : supabase
              .from("vw_produtos_public")
              .select("*, product_variants(*)")
              .eq("id", id);
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(consulta.maybeSingle()),
          PRAZO_DA_PAGINA_DO_CATALOGO_MS,
          () => erroDeConsultaSemResposta(),
        );
        // Falha não é "o produto sumiu": a tela fica com o que tem.
        if (error) throw error;
        redeConfirmada = true;
        if (montadoRef.current) {
          setProdutoReleituraErro((atual) => (atual === id ? null : atual));
        }
        if (consultaNaPartida !== consultaDoCatalogoRef.current) return;
        if (tempoRealPassouNaFrente()) return;
        const relido = data ? mapProductFromDB(data) : null;
        // Uma releitura do catálogo já em voo saiu do servidor antes desta
        // resposta: o produto relido vale mais que ela (mesma regra do tempo
        // real, `produtosTocadosNaConsultaRef`).
        produtosTocadosNaConsultaRef.current?.set(id, relido);
        setProducts((prev) => {
          if (!relido) {
            return (
              mesclarProdutoNaLista(prev, { eventType: "DELETE", id }) ?? prev
            );
          }
          // Igual ao que está na tela: mesma lista, nenhum card redesenha.
          const naTela = prev.find((p) => p.id === id);
          if (naTela && produtoIgual(naTela, relido)) {
            return prev;
          }
          return (
            mesclarProdutoNaLista(prev, {
              eventType: "UPDATE",
              id,
              registro: relido,
            }) ?? prev
          );
        });
        const vault = await DataVault.init();
        // O motor grava o cofre ANTES de avisar: evento que chegou enquanto o
        // cofre abria já está lá, e a cópia relida é mais velha que ele.
        if (tempoRealPassouNaFrente()) return;
        if (relido) await vault.put("products", relido);
        else await vault.deleteById("products", id);
      } catch (err) {
        console.warn("[StoreContext] produto não relido:", err);
        if (
          !redeConfirmada &&
          montadoRef.current &&
          // Só um catálogo MAIS NOVO que CHEGOU dispensa o aviso: a releitura
          // automática que também falha não pode engolir esta falha.
          consultaDoCatalogoComSucessoRef.current <= consultaNaPartida &&
          !tempoRealPassouNaFrente()
        ) {
          setProdutoReleituraErro(id);
        }
      }
    },
    [usaFontePainel],
  );

  const updateConfig = useCallback(
    async (
      updates: Partial<StoreConfig>,
      options?: UpdateConfigOptions,
    ): Promise<boolean> => {
      // Captura o contrato antes da rede: mutar options não troca o destinatário.
      const isCurrent = options?.isCurrent;
      const silent = options?.silent === true;
      const silentSuccess = options?.silentSuccess === true;
      const vistos = options?.vistos;
      let invalidated = false;
      const current = () => {
        if (invalidated) return false;
        try {
          if (isCurrent && isCurrent() !== true) invalidated = true;
        } catch {
          invalidated = true;
        }
        return !invalidated;
      };
      try {
        if (!current()) return false;
        if (!isAdmin) {
          if (!silent && current()) toast.error("Acesso negado");
          return false;
        }

        const dbUpdates: any = {};
        const identityUpdates: Partial<StoreConfig> = {};
        if (updates.freeShippingCardStyle !== undefined)
          dbUpdates.free_shipping_card_style = updates.freeShippingCardStyle;
        if (updates.freeShippingMin !== undefined)
          dbUpdates.free_shipping_min = updates.freeShippingMin;
        if (updates.shippingFee !== undefined)
          dbUpdates.shipping_fee = updates.shippingFee;
        if (updates.whatsappNumber !== undefined)
          // Laudo 31/08 (menor E): limpar o campo no painel não replanta a
          // sentinela "" que a 20261033000000 apagou do banco — vazio é NULL.
          dbUpdates.whatsapp_number = updates.whatsappNumber || null;
        if (updates.shareText !== undefined)
          dbUpdates.share_text = updates.shareText;
        if (updates.businessHours !== undefined)
          dbUpdates.business_hours = updates.businessHours || null;
        if (updates.enableReviews !== undefined)
          dbUpdates.enable_reviews = updates.enableReviews;
        if (updates.enableCoupons !== undefined)
          dbUpdates.enable_coupons = updates.enableCoupons;
        if (updates.logoUrl !== undefined) {
          identityUpdates.logoUrl = updates.logoUrl;
          dbUpdates.logo_url = identityUpdates.logoUrl;
        }
        if (updates.primaryColor !== undefined) {
          identityUpdates.primaryColor = updates.primaryColor;
          dbUpdates.primary_color = identityUpdates.primaryColor;
        }
        if (updates.secondaryColor !== undefined) {
          identityUpdates.secondaryColor = updates.secondaryColor;
          dbUpdates.secondary_color = identityUpdates.secondaryColor;
        }
        if (updates.accentColor !== undefined) {
          identityUpdates.accentColor = updates.accentColor;
          dbUpdates.accent_color = identityUpdates.accentColor;
        }
        if (updates.brandingAssets !== undefined) {
          // Cópia validada e congelada antes do await; o chamador pode editar
          // o rascunho enquanto a RPC aguarda sem alterar o pedido confirmado.
          identityUpdates.brandingAssets =
            updates.brandingAssets === null
              ? null
              : parseBrandingAssets(updates.brandingAssets);
          dbUpdates.branding_assets = identityUpdates.brandingAssets;
        }
        if (updates.themeMode !== undefined)
          dbUpdates.theme_mode = updates.themeMode;
        if (updates.realTimeSalesAlerts !== undefined)
          dbUpdates.real_time_sales_alerts = updates.realTimeSalesAlerts;
        if (updates.pushMarketingEnabled !== undefined)
          dbUpdates.push_marketing_enabled = updates.pushMarketingEnabled;
        if (updates.minAppVersion !== undefined)
          dbUpdates.min_app_version = updates.minAppVersion;
        if (updates.storeName !== undefined) {
          identityUpdates.storeName = updates.storeName;
          dbUpdates.store_name = identityUpdates.storeName;
        }
        if (updates.storeCity !== undefined) {
          identityUpdates.storeCity = updates.storeCity;
          dbUpdates.store_city = identityUpdates.storeCity;
        }
        if (updates.storeState !== undefined) {
          identityUpdates.storeState = updates.storeState;
          dbUpdates.store_state = identityUpdates.storeState;
        }
        // 20261167000000: endereço e descrição — campos da página Sobre a
        // Loja, gravados pela RPC genérica (não entram no pacote de
        // identidade; a save_store_identity rejeita chaves fora das 8).
        if (updates.storeAddress !== undefined)
          dbUpdates.store_address = updates.storeAddress;
        if (updates.storeDescription !== undefined)
          dbUpdates.store_description = updates.storeDescription;
        // 20261239000000: quem é a loja (razão social, CNPJ/CPF, e-mail de
        // atendimento) — pela RPC genérica, fora do pacote de identidade.
        if (updates.storeLegalName !== undefined)
          dbUpdates.store_legal_name = updates.storeLegalName;
        if (updates.storeLegalDocument !== undefined)
          dbUpdates.store_legal_document = updates.storeLegalDocument;
        if (updates.storeSupportEmail !== undefined)
          dbUpdates.store_support_email = updates.storeSupportEmail;
        if (updates.originCep !== undefined)
          dbUpdates.origin_cep = updates.originCep;
        if (updates.shippingProvider !== undefined)
          dbUpdates.shipping_provider = updates.shippingProvider;
        if (updates.enabledShippingMethods !== undefined)
          dbUpdates.enabled_shipping_methods = updates.enabledShippingMethods;
        if (updates.shippingCoverage !== undefined)
          dbUpdates.shipping_coverage = updates.shippingCoverage;
        if (updates.localDeliveryFee !== undefined)
          dbUpdates.local_delivery_fee = updates.localDeliveryFee;
        // "Como entrego na minha cidade" (16/10/2026): chave omitida =>
        // `upsert_store_config` preserva o valor atual; `false` e `0` são
        // valores (por isso `!== undefined`, nunca truthiness).
        if (updates.localDeliveryEnabled !== undefined)
          dbUpdates.local_delivery_enabled = updates.localDeliveryEnabled;
        if (updates.localDeliveryDays !== undefined)
          dbUpdates.local_delivery_days = updates.localDeliveryDays;
        if (updates.localCepRange !== undefined)
          dbUpdates.local_cep_range = updates.localCepRange;
        if (updates.homeSections !== undefined)
          dbUpdates.home_sections = updates.homeSections;
        if (updates.nationalShippingStrategy !== undefined)
          dbUpdates.national_shipping_strategy =
            updates.nationalShippingStrategy;
        if (updates.nationalShippingMin !== undefined)
          dbUpdates.national_shipping_min = updates.nationalShippingMin;
        if (updates.nationalDiscountType !== undefined)
          dbUpdates.national_discount_type = updates.nationalDiscountType;
        if (updates.nationalDiscountValue !== undefined)
          dbUpdates.national_discount_value = updates.nationalDiscountValue;
        if (updates.nationalBenefitScope !== undefined)
          dbUpdates.national_benefit_scope = updates.nationalBenefitScope;
        // FORMAS DE PAGAMENTO POR LOJA (25/09/2026, migration
        // 20261174000000): a lojista liga/desliga pix/cartão/dinheiro na
        // entrega. Chave omitida => `upsert_store_config` preserva o valor
        // atual (padrão "partial update" de toda a função); mandar SEMPRE
        // que a chamadora passar a lista (mesmo vazia) é o que permite
        // AdminSettingsView gravar "desligou a última", que o trigger do
        // banco (store_config_exige_forma_de_pagamento) então recusa.
        if (updates.formasPagamentoEntrega !== undefined)
          dbUpdates.formas_pagamento_entrega = updates.formasPagamentoEntrega;
        // "Está certo" da Loja pronta (20261652000000): só `true` vai ao banco,
        // que carimbe a data. Não existe desconfirmar — `false` nunca sai daqui.
        if (updates.entregaConfirmada === true)
          dbUpdates.entrega_confirmada_em = true;
        if (updates.pagamentoConfirmado === true)
          dbUpdates.pagamento_confirmado_em = true;

        const listasVistas = listasVistasDoPedido(vistos, dbUpdates);
        if (!current()) return false;
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            (supabase.rpc as any)("upsert_store_config", {
              config_json: listasVistas
                ? { ...dbUpdates, vistos: listasVistas }
                : dbUpdates,
            }),
          ) as Promise<{ data: unknown; error: unknown }>,
          PRAZO_DE_SALVAR_A_CONFIG_MS,
          () =>
            erroDeConsultaSemResposta(
              "Sem resposta da rede. Confira se a mudança apareceu antes de tentar de novo.",
            ),
        );

        if (!current()) return false;
        if (error) throw error;

        // A RPC não errou, mas "não errou" não é "gravou o que pedimos" --
        // ela tem lista fixa de colunas e descarta em silêncio o que não
        // conhece. Falha fechado: retorno vazio, nulo ou de formato que não
        // dá para avaliar é falha, nunca sucesso.
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          if (!current()) return false;
          console.error(
            "[StoreContext] Update retornou em formato inesperado:",
            data,
          );
          if (!silent && current())
            toast.error(
              "Não foi possível confirmar que as configurações foram salvas. Tente novamente.",
            );
          return false;
        }

        const gravado = data as Record<string, unknown>;
        // `Map`, não indexação de `gravado` por `chave` -- o operador `in`
        // enxerga o PROTÓTIPO do objeto (`"constructor" in gravado` é
        // `true` mesmo que o banco jamais tenha devolvido essa coluna), e
        // `gravado[chave]`/`dbUpdates[chave]` são exatamente o padrão que
        // `security/detect-object-injection` aponta. `Map.has`/`Map.get`
        // olham só chave própria, nunca protótipo.
        const gravadoMap = new Map(Object.entries(gravado));
        const chavesNaoConfirmadas = Object.entries(dbUpdates)
          .filter(([chave, valorEnviado]) => {
            const tipo = TIPO_DAS_COLUNAS_STORE_CONFIG.get(chave);
            if (!tipo || !gravadoMap.has(chave)) return true;
            return !valorFoiGravado(tipo, valorEnviado, gravadoMap.get(chave));
          })
          .map(([chave]) => chave);

        if (chavesNaoConfirmadas.length > 0) {
          if (!current()) return false;
          console.error(
            "[StoreContext] Update não confirmado para:",
            chavesNaoConfirmadas,
            { enviado: dbUpdates, gravado },
          );
          if (!silent && current())
            toast.error(
              "Não deu para confirmar que tudo foi salvo. Tente salvar de novo antes de sair da tela.",
            );
          return false;
        }

        if (!current()) return false;
        const liberacoes = liberacoesDaLinha(gravado);
        const pagamentoPublico = pagamentoPublicoDaLinha(gravado);
        atualizarPagamentoDaLojaPeloBanco(pagamentoPublico);
        geracaoDaConfigRef.current += 1;
        setConfig((prev) => {
          if (!current()) return prev;
          const {
            logoUrl: _logoUrl,
            storeName: _storeName,
            storeCity: _storeCity,
            storeState: _storeState,
            primaryColor: _primaryColor,
            secondaryColor: _secondaryColor,
            accentColor: _accentColor,
            brandingAssets: _brandingAssets,
            pagamentoOnline: _pagamentoOnline,
            mpPublicKey: _mpPublicKey,
            ...otherUpdates
          } = updates;
          const newConfig = {
            ...prev,
            ...otherUpdates,
            ...identityUpdates,
            ...liberacoes,
            ...pagamentoPublico,
          };
          // Persist to DataVault
          // Pelo singleton e com erro logado (revisão 20260825-1050).
          if (!current()) return prev;
          DataVault.init()
            .then((vault) => {
              if (current())
                return vault.put("store_config", {
                  id: "singleton",
                  ...semPagamentoPublico(newConfig),
                });
            })
            .catch((err) => {
              if (current())
                console.warn(
                  "[StoreContext] config não gravada no cache offline:",
                  err,
                );
            });
          return newConfig;
        });
        // Aplica a cor capturada pela mesma regra da vitrine: ausência e
        // #000000 não pintam. O rascunho pode ter mudado durante o await.
        if (!current()) return false;
        applyBranding(
          corPrimariaEfetiva({
            primaryColor: identityUpdates.primaryColor,
          } as StoreConfig),
        );
        if (!current()) return false;
        if (!silent && !silentSuccess) toast.success("Configurações salvas");
        return true;
      } catch (err) {
        // Caça 27/11 (20261643000000): a lista que a tela viu já não é a do
        // banco — outro aparelho gravou no meio. Nada foi gravado. Relê a
        // configuração (a tela passa a mostrar a lista nova) e avisa.
        if (ehListaQueMudou(err)) {
          void buscarConfigRef.current();
          if (!current()) return false;
          console.warn("[StoreContext] Lista mudou em outro aparelho:", err);
          if (!silent) toast.error(avisoDaListaQueMudou(err));
          return false;
        }
        // Sem resposta no prazo: a gravação pode ter chegado ao servidor.
        // Relê o estado real (a resposta tardia da RPC é descartada pelo
        // prazo e nunca vira aviso de sucesso) e manda a lojista conferir.
        if (ehConsultaSemResposta(err)) {
          void buscarConfigRef.current();
          if (!current()) return false;
          console.error("[StoreContext] Update sem resposta no prazo:", err);
          if (!silent && current()) toast.error((err as Error).message);
          return false;
        }
        if (!current()) return false;
        console.error("[StoreContext] Update error:", err);
        if (!silent && current()) {
          // FORMAS DE PAGAMENTO POR LOJA (revisão Opus do commit 085282c3,
          // anotação 4): o trigger `store_config_exige_forma_de_pagamento`
          // recusa com este texto CRU (sem prosa — o mesmo marcador que a
          // edge credenciais-mercado-pago já traduz do lado dela) quando o
          // `pixLigado` em memória do painel está STALE — a lojista
          // desligou o PIX pelo app por outra aba/sessão ENTRE abrir o
          // card de formas de pagamento e tentar desligar a última forma
          // na entrega. O genérico "Erro ao salvar" não diz o que fazer;
          // isto diz.
          const mensagemCrua =
            err && typeof err === "object" && "message" in err
              ? (err as { message?: unknown }).message
              : undefined;
          // "Como entrego na minha cidade" (16/10/2026): a trigger
          // `store_config_so_retirada_exige_retirada` recusa "Só retiro"
          // (entrega própria desligada) sem a retirada ligada e sem o
          // endereço da loja — a lojista corrige na própria tela, e o texto
          // diz como.
          toast.error(
            mensagemCrua === "LOJA_SEM_FORMA_DE_PAGAMENTO"
              ? "Ligue ao menos uma forma de pagamento — o PIX pelo app está desligado"
              : mensagemCrua === "LOJA_SO_RETIRADA_SEM_RETIRADA"
                ? "Para entregar só por retirada, ligue a retirada na loja e cadastre o endereço da loja."
                : (mensagemDeErroDeSessaoDoPainel(err) ??
                  "Erro ao salvar as configurações"),
          );
        }
        return false;
      }
    },
    [isAdmin, applyBranding],
  );

  useEffect(() => {
    console.log(
      "[StoreContext] Effect triggered. loading:",
      loading,
      "isAdmin:",
      isAdmin,
    );
    fetchConfig();
    // Banner do topo: pedido junto da configuração, sem esperar a Home montar
    // (era o último elo da fila na 1a visita). Uma vez só por carga da página.
    pedirBannersNoBoot();
    fetchProducts();
  }, [fetchConfig, fetchProducts]);

  // ── Realtime Sync: Start/Stop engine ──
  // `cofrePronto` (estado) e não `vaultRef` (ref) é quem manda este efeito
  // reagir: ref não é dependência, então o cofre ficar pronto DEPOIS de
  // `isLoaded` não redisparava nada e a aba ficava sem tempo real até
  // recarregar a página. O guarda do `vaultRef.current` continua porque é ele
  // que entrega o cofre para o motor.
  useEffect(() => {
    if (!isLoaded || !cofrePronto || !vaultRef.current) return;

    console.log(
      `[StoreContext] Starting RealtimeSyncEngine (isLeader: ${isLeader}, isAdmin: ${isAdmin})`,
    );
    // 4o argumento = canal de catálogo: só o lojista.
    const cleanup = RealtimeSyncEngine.start(
      vaultRef.current,
      isLeader,
      isAdmin,
      isAdmin,
    );

    return () => {
      cleanup();
    };
  }, [isLoaded, cofrePronto, isLeader, isAdmin]);

  // ── Realtime Sync: Listen for changes applied by RealtimeSyncEngine ──
  useSyncListener(
    ["store_config"],
    useCallback(
      (event) => {
        if (event.store === "store_config" && event.newRecord) {
          const mapped = mapConfig(event.newRecord);
          if (
            mapped.minAppVersion &&
            mapped.minAppVersion !== config.minAppVersion
          ) {
            console.log(
              "[StoreContext] New mandatory version detected via Realtime!",
            );
          }
          // Laudo 0109 (P-5): mesma guarda do fetchConfig — eco do realtime
          // com config IDÊNTICA não troca o objeto (cada eco re-renderizava
          // a casa inteira de graça). O ao vivo é mais novo que toda leitura
          // em voo: sobe a geração (antes de aplicar) para a resposta velha
          // ser descartada e relida, em vez de restaurar o valor antigo.
          geracaoDaConfigRef.current += 1;
          if (montadoRef.current) {
            atualizarPagamentoDaLojaPeloBanco(mapped);
          }
          setConfig((prev) => (configIgual(mapped, prev) ? prev : mapped));
          applyBranding(corPrimariaEfetiva(mapped));
          // Configuração de verdade chegou pelo tempo real (evento ao vivo ou
          // catch-up): mesmo par da cópia do aparelho. Sem isto o aviso de
          // "dados indisponíveis" ficava preso depois de uma resposta boa, e
          // as novas tentativas automáticas seguiam insistindo à toa.
          configResolvidaRef.current = true;
          setConfigIndisponivel(false);
        }
      },
      [mapConfig, applyBranding, config.minAppVersion, configIgual],
    ),
  );

  useSyncListener(
    ["products"],
    useCallback(async (event) => {
      // Re-read products from DataVault when Realtime updates them.
      // Pelo singleton (revisão 20260825-1050): se outra aba subiu a versão
      // do banco, a conexão antiga está fechada — init() reabre e a releitura
      // deste listener volta a funcionar sem recarregar a página.
      //
      // C4 (laudo novos-ângulos 01/09): evento de UMA linha não precisa
      // reler o cofre inteiro — o motor já aplicou a mudança no cofre antes
      // de avisar, então o merge fino troca só o slot do registro afetado e
      // preserva a identidade (e o memo) dos outros cards. A leitura total
      // fica para os eventos que não trazem registro decidível: catchUp,
      // broadcast em massa, ou registro que sumiu do cofre entre o motor e
      // esta leitura.
      const eventoId =
        (event.newRecord as any)?.id ?? (event.oldRecord as any)?.id;
      // Antes de qualquer espera: uma releitura de produto que responda
      // durante a leitura do cofre abaixo já tem de saber deste evento.
      if (eventoId) {
        const eventos = eventosAoVivoPorProdutoRef.current;
        eventos.set(eventoId, (eventos.get(eventoId) ?? 0) + 1);
      } else {
        eventosAoVivoSemProdutoRef.current += 1;
      }
      try {
        const vault = await DataVault.init();

        if (event.eventType === "DELETE" && eventoId) {
          produtosTocadosNaConsultaRef.current?.set(eventoId, null);
          setProdutoReleituraErro((atual) =>
            atual === eventoId ? null : atual,
          );
          setProducts(
            (prev) =>
              mesclarProdutoNaLista(prev, {
                eventType: "DELETE",
                id: eventoId,
              }) ?? prev,
          );
          return;
        }

        if (
          (event.eventType === "INSERT" || event.eventType === "UPDATE") &&
          eventoId
        ) {
          const atualizado = await vault.getById<Product>("products", eventoId);
          if (atualizado) {
            produtosTocadosNaConsultaRef.current?.set(eventoId, atualizado);
            setProdutoReleituraErro((atual) =>
              atual === eventoId ? null : atual,
            );
            setProducts(
              (prev) =>
                mesclarProdutoNaLista(prev, {
                  eventType: event.eventType,
                  id: eventoId,
                  registro: atualizado,
                }) ?? prev,
            );
            return;
          }
        }

        const freshProducts = await vault.getAllOrThrow<Product>("products");
        // Com a 1ª página na tela (lista parcial), cofre VAZIO só quer dizer
        // que o catálogo ainda não foi gravado: apagar a vitrine faria piscar.
        // Cofre com produtos é catálogo inteiro: a lista deixa de ser parcial.
        if (catalogoParcialRef.current) {
          if (freshProducts.length === 0) return;
          catalogoParcialRef.current = false;
          paginasJaLidasRef.current = null;
          setCatalogoParcial(false);
        }
        // O sincronizador entregou o catálogo: limpa a falha anterior e para
        // as tentativas automáticas (mesmo padrão de `store_config` acima).
        if (freshProducts.length > 0) {
          tentativasDoCatalogoRef.current = 0;
          releituraDaCopiaFeitaRef.current = false;
          if (timerDoCatalogoRef.current) {
            clearTimeout(timerDoCatalogoRef.current);
            timerDoCatalogoRef.current = null;
          }
          setCatalogoErro(false);
        }
        setProdutoReleituraErro(null);
        setProducts(freshProducts);
      } catch (err) {
        // Leitura do cofre falhou -- manter o que já está na tela é
        // melhor que esvaziar a vitrine por causa de uma falha de
        // leitura.
        console.warn(
          "[StoreContext] Falha ao reler o cofre; mantendo a lista atual:",
          err,
        );
      }
    }, []),
  );

  // CÓPIA VELHA (T3, 23/09/2026): sem consumidor (nenhum chamador de
  // `useStore()` destrutura `calculateShipping` -- grep confirmado antes
  // desta edição). Mantida no contrato do contexto por segurança de tipo
  // (StoreContextType é público), mas delegando à fonte única
  // (`estrategias-de-frete.ts`) em vez de carregar uma SEGUNDA cópia da
  // regra de frete grátis (lição #53) -- inclusive a trava de login que já
  // morreu nas outras duas cópias (CartContext, ShippingCalculator) desde a
  // frente B (03/09).
  const calculateShipping = useCallback(
    (cart: CartItem[], selectedOption?: ShippingOption | null) => {
      if (cart.length === 0) return 0;
      if (!selectedOption) return config.shippingFee;

      const subtotal = cart.reduce((sum, item) => {
        return (
          sum +
          precoVendido(
            item.product,
            item.product.variants?.find((v) => v.id === item.variantId),
          ) *
            item.quantity
        );
      }, 0);
      const temItemMarcado = cart.some((item) => item.product.freeShipping);

      return precoFinalDaOpcao(selectedOption, {
        config,
        subtotal,
        temItemMarcado,
      });
    },
    [config],
  );

  const refresh = useCallback(
    async (options?: { onlyConfig?: boolean }) => {
      if (options?.onlyConfig) {
        await fetchConfig();
      } else {
        await fetchConfig();
        await fetchProducts();
      }
    },
    [fetchConfig, fetchProducts],
  );

  const contextValue = React.useMemo(
    () => ({
      config,
      isLoaded,
      products,
      incluirProduto,
      loadingProducts,
      catalogoErro,
      catalogoDaRedeAplicado,
      produtoReleituraErro,
      catalogoParcial,
      configIndisponivel,
      updateConfig,
      refresh,
      fetchProducts,
      relerProduto,
      calculateShipping,
    }),
    [
      config,
      isLoaded,
      products,
      incluirProduto,
      loadingProducts,
      catalogoErro,
      catalogoDaRedeAplicado,
      produtoReleituraErro,
      catalogoParcial,
      configIndisponivel,
      updateConfig,
      refresh,
      fetchProducts,
      relerProduto,
      calculateShipping,
    ],
  );

  // Contexto do frete (release 1.5.3): um TEXTO derivado de três campos do
  // config — muda só quando provedor, transportadoras/retirada ou endereço
  // mudam, e é isso que a ShippingCalculator observa para recotar.
  const contextoDoFrete = contextoDaLojaParaFrete(config);

  return (
    <StoreContext.Provider value={contextValue}>
      <ContextoDoFreteDaLoja.Provider value={contextoDoFrete}>
        {children}
      </ContextoDoFreteDaLoja.Provider>
    </StoreContext.Provider>
  );
}

export const useStore = () => {
  const context = useContext(StoreContext);
  if (context === undefined) {
    throw new Error("useStore must be used within a StoreProvider");
  }
  return context;
};
