/**
 * RealtimeSyncEngine — Centralized Supabase Realtime → IndexedDB Sync
 *
 * Subscribes to postgres_changes on ALL monitored tables and:
 * 1. Applies changes to the DataVault (IndexedDB)
 * 2. Notifies React via callbacks for instant UI updates
 *
 * Tables monitored:
 * - produtos        → products store
 * - categorias      → categories store
 * - banners         → banners store
 * - store_config    → store_config store
 * - product_variants → product_variants store
 *
 * Cupons NÃO são espelhados: a gaveta nunca foi lida e guardava os códigos
 * no aparelho (ver o comentário em TABLE_CONFIGS).
 *
 * @module realtimeSyncEngine
 */

import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import { DataVault, type StoreName } from "@/lib/dataVault";
import {
  catalogoEmVoo,
  esperarCatalogoEmVoo,
} from "@/lib/deposito-do-catalogo";
import { estoqueDasAtivas } from "@/lib/estoque-das-ativas";
import { formasPagamentoNaEntregaValidas } from "@/lib/formas-de-pagamento-na-entrega";
import {
  geracaoDoCofre,
  invalidarGravacoesEmVoo,
} from "@/lib/geracao-do-cofre";
import { MAXIMO_DE_PAGINAS, TAMANHO_DA_PAGINA } from "@/lib/ler-em-paginas";
import { liberacoesDaLinha } from "@/lib/loja-se-preparando";
import { mapProductFromDB, mapVariantFromDB } from "@/lib/mappers";
import {
  PRAZO_DA_CONSULTA_DA_SINCRONIZACAO_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { supabase } from "@/lib/supabase";
import type { Product } from "@/types";
import type {
  RealtimeChannel,
  RealtimePostgresChangesPayload,
} from "@supabase/supabase-js";

// ─── Types ───────────────────────────────────────────────────────────────────

export type RealtimeEventType = "INSERT" | "UPDATE" | "DELETE";

export interface SyncEvent {
  table: string;
  store: StoreName;
  eventType: RealtimeEventType;
  newRecord?: any;
  oldRecord?: any;
}

export type SyncCallback = (event: SyncEvent) => void;

// ─── Table → Store mapping ──────────────────────────────────────────────────

interface TableConfig {
  /** Supabase table name */
  table: string;
  /** DataVault store name */
  store: StoreName;
  /**
   * Transform the raw Supabase payload.new into the app-domain shape
   * that's stored in IndexedDB. If null, store the raw record as-is.
   */
  mapRecord: ((raw: any) => any) | null;
}

// Exportado para teste: `tests/front/realtime-sync-engine-identidade-da-loja.test.ts`
// exercita `mapRecord` diretamente, sem montar toda a cadeia de assinatura
// Realtime/DataVault que os métodos de `RealtimeSyncEngine` dependem.
export const TABLE_CONFIGS: TableConfig[] = [
  {
    table: "produtos",
    store: "products",
    mapRecord: (raw: any) => mapProductFromDB(raw),
  },
  {
    table: "categorias",
    store: "categories",
    mapRecord: (raw: any) => ({
      id: raw.id,
      name: raw.nome,
      slug: raw.slug || "",
      description: raw.descricao || "",
      isActive: raw.ativo ?? true,
      icone: raw.icone ?? null,
      iconeForma: raw.icone_forma ?? null,
      createdAt: raw.created_at,
    }),
  },
  {
    table: "banners",
    store: "banners",
    // COMPLETO (conserto 5, revisão 20260825-2115): este mapRecord alimenta
    // o syncAll, que faz replaceAll da loja inteira de banners no DataVault
    // — mapear só as 8 colunas antigas empobrecia o cache depois que a
    // migration 20261000000000 tornou as outras 15 reais: banner salvo com
    // subtitulo/selo/modelo voltava SEM eles no offline/cache frio.
    // Conversões idênticas às do useBanners (Number na opacidade, datas
    // como vêm em ISO, showTextOverlay com default true).
    mapRecord: (raw: any) => ({
      id: raw.id,
      imageUrl: raw.image_url || raw.imagem_url,
      desktopImageUrl: raw.desktop_image_url || null,
      title: raw.title || "",
      link: raw.link || undefined,
      position: raw.position,
      active: raw.active ?? raw.ativo ?? true,
      order: raw.order || 0,
      subtitle: raw.subtitle || "",
      subtitleColor: raw.subtitle_color || "",
      titleColor: raw.title_color || "",
      buttonText: raw.button_text || "",
      buttonBgColor: raw.button_bg_color || "",
      buttonTextColor: raw.button_text_color || "",
      fontFamily: raw.font_family || "",
      overlayColor: raw.overlay_color || "",
      overlayOpacity:
        raw.overlay_opacity !== null && raw.overlay_opacity !== undefined
          ? Number(raw.overlay_opacity)
          : undefined,
      badgeText: raw.badge_text || "",
      templateType: raw.template_type || "default",
      productId: raw.product_id || undefined,
      startDate: raw.start_date || null,
      endDate: raw.end_date || null,
      showTextOverlay: raw.show_text_overlay ?? true,
    }),
  },
  {
    table: "store_config",
    store: "store_config",
    mapRecord: (raw: any) => ({
      id: "singleton",
      freeShippingMin:
        raw.free_shipping_min !== null && raw.free_shipping_min !== undefined
          ? Number(raw.free_shipping_min)
          : undefined,
      freeShippingCardStyle: raw.free_shipping_card_style ?? undefined,
      shippingFee:
        raw.shipping_fee !== null && raw.shipping_fee !== undefined
          ? Number(raw.shipping_fee)
          : undefined,
      whatsappNumber: raw.whatsapp_number,
      shareText: raw.share_text,
      businessHours: raw.business_hours,
      enableReviews: raw.enable_reviews,
      enableCoupons: raw.enable_coupons,
      logoUrl: raw.logo_url,
      primaryColor: raw.primary_color,
      secondaryColor: raw.secondary_color,
      accentColor: raw.accent_color,
      brandingAssets: raw.branding_assets,
      themeMode: raw.theme_mode,
      realTimeSalesAlerts: raw.real_time_sales_alerts,
      pushMarketingEnabled: raw.push_marketing_enabled,
      minAppVersion: raw.min_app_version,
      originCep: raw.origin_cep,
      shippingProvider: raw.shipping_provider,
      enabledShippingMethods: raw.enabled_shipping_methods,
      shippingCoverage: raw.shipping_coverage,
      localDeliveryFee:
        raw.local_delivery_fee !== null && raw.local_delivery_fee !== undefined
          ? Number(raw.local_delivery_fee)
          : undefined,
      localCepRange: raw.local_cep_range,
      // "Como entrego na minha cidade" (16/10/2026): sem estes dois, o eco do
      // Realtime religaria a entrega própria de quem escolheu "Só retiro" —
      // o `mapConfig` do StoreContext lê "ausente" como o padrão de hoje.
      // Banco sem as colunas (ou valor nulo) segue `undefined`.
      localDeliveryEnabled: raw.local_delivery_enabled ?? undefined,
      localDeliveryDays:
        raw.local_delivery_days !== null &&
        raw.local_delivery_days !== undefined
          ? Number(raw.local_delivery_days)
          : undefined,
      homeSections: raw.home_sections,
      // 20261171000000 (T3, 23/09): banco sem as colunas -- `undefined`,
      // mesmo tratamento das demais colunas deste mapa (o merge com o
      // config já carregado NÃO sobrescreve com ausência; StoreContext é
      // quem preenche o ESPELHO LEGADO na leitura inicial).
      nationalShippingStrategy:
        raw.national_shipping_strategy !== null &&
        raw.national_shipping_strategy !== undefined
          ? raw.national_shipping_strategy
          : undefined,
      nationalShippingMin:
        raw.national_shipping_min !== null &&
        raw.national_shipping_min !== undefined
          ? Number(raw.national_shipping_min)
          : undefined,
      nationalDiscountType:
        raw.national_discount_type !== undefined
          ? raw.national_discount_type
          : undefined,
      nationalDiscountValue:
        raw.national_discount_value !== null &&
        raw.national_discount_value !== undefined
          ? Number(raw.national_discount_value)
          : undefined,
      nationalBenefitScope:
        raw.national_benefit_scope !== null &&
        raw.national_benefit_scope !== undefined
          ? raw.national_benefit_scope
          : undefined,
      // Sem estes três, a identidade da loja (Tarefa 2/3 do bloco "o app
      // para de inventar endereço") some assim que o app carrega
      // `store_config` pelo caminho offline/realtime em vez de vir direto
      // do `StoreContext` -- era uma terceira cópia da mesma lista de
      // colunas, desatualizada em relação à RPC e à view do banco.
      storeName: raw.store_name,
      storeCity: raw.store_city,
      storeState: raw.store_state,
      storeAddress: raw.store_address,
      storeDescription: raw.store_description,
      storeLegalName: raw.store_legal_name,
      storeLegalDocument: raw.store_legal_document,
      storeSupportEmail: raw.store_support_email,
      formasPagamentoEntrega: formasPagamentoNaEntregaValidas(
        raw.formas_pagamento_entrega,
      ),
      // Loja pronta (20261652000000): coluna vazia = a loja nova ainda não
      // confirmou; com data = confirmou. Sem a coluna (banco atrasado) o campo
      // nem aparece, e o StoreContext lê ausência como confirmado.
      ...(raw.entrega_confirmada_em !== undefined && {
        entregaConfirmada: raw.entrega_confirmada_em !== null,
      }),
      ...(raw.pagamento_confirmado_em !== undefined && {
        pagamentoConfirmado: raw.pagamento_confirmado_em !== null,
      }),
      // 20261655000000: o que a loja oferece agora, das mesmas datas.
      ...liberacoesDaLinha(raw),
    }),
  },
  // CUPONS NÃO ENTRAM AQUI (caça 4, A1): a gaveta `coupons` do cofre nunca foi
  // lida por ninguém (a tela de Cupons usa o próprio hook e o cache em
  // memória) e guardava código, valor e limite de todos os cupons no aparelho
  // do lojista, legíveis no DevTools depois do "Sair".
  {
    table: "product_variants",
    store: "product_variants",
    mapRecord: (raw: any) => mapVariantFromDB(raw),
  },
];

// ─── Singleton ───────────────────────────────────────────────────────────────

const NOME_DO_CANAL_DE_SINCRONIZACAO = "datavault-sync";
let _channel: RealtimeChannel | null = null;
let _iniciandoCanal = false;
let _geracaoDoCanal = 0;
let _bcListener: ((event: MessageEvent) => void) | null = null;
let _isCatchingUp = false;
// Geração (src/lib/geracao-do-cofre.ts) da rodada que detém a trava acima: uma
// rodada de geração antiga (o motor parou ou o "Sair" esqueceu o cofre) não
// segura a trava contra a rodada da sessão nova, e o `finally` dela não solta
// a trava que já é da outra.
let _geracaoDaRodada = 0;
// Só vale para a consulta em andamento: a próxima rodada reconfere ausências.
let _produtosTocados: Set<string> | null = null;
// Produtos cujo detalhe da rodada foi descartado porque o realtime os tocou no
// meio da busca. O evento ao vivo iguala o horário do cache ao do servidor, então
// a comparação de horários da próxima rodada NÃO os buscaria de novo: este
// conjunto força a busca até um detalhe ser de fato gravado.
const _produtosParaReconciliar = new Set<string>();
// realtimeSyncEngine-317: janela mínima entre rodadas de catchUp disparadas
// pelos gatilhos de reconexão/visibilidade (ver `rodadaPorGatilho` em
// `start`). Rodadas por outros caminhos (inscrição no canal, chamada direta)
// não passam pela janela.
const JANELA_MINIMA_ENTRE_GATILHOS_MS = 60_000;
// Sem canal de catálogo (visitante e cliente logada): a aba secundária não lê
// o banco nem tem canal; ao voltar à aba ela manda este aviso pelo
// BroadcastChannel e a líder faz a rodada (pela janela acima). Mensagem sem
// corpo: nenhum dado trafega.
const PEDIDO_DE_RODADA_ENTRE_ABAS = "pede_rodada";
let _ultimoGatilhoDeRodada = 0;
let _connectivityListeners: (() => void) | null = null;
const _listeners = new Set<SyncCallback>();
const bc = criarCanalDeAbas("ikcous_realtime_db_sync");

// ─── Engine ──────────────────────────────────────────────────────────────────

/**
 * dataVault-129: quem chegou até aqui segurando uma instância capturada há
 * tempo (o `start(vault)` do StoreContext guarda-a por closure) pode estar
 * segurando uma CONEXÃO MORTA — `onversionchange` fechou-a quando outra aba
 * subiu a versão do cofre. Escrever nela é InvalidStateError (só console) e
 * ler com `getAll` devolve `[]`, que o catchUp leria como "cofre vazio".
 * Nas bordas ASSÍNCRONAS (`_applyChangeAndNotify`, `catchUp`) a instância é
 * re-resolvida: a sadia volta como está; a morta é substituída pela
 * reaberta (o init memoriza a promessa do singleton — custo desprezível).
 * Dublês de teste não implementam `isClosed` e passam direto.
 *
 * Exportada por ser a peça testável do conserto (prova de mutação: remover
 * a consulta a `isClosed` faz o teste de reabertura falhar).
 */
export async function cofreVivo(instancia: DataVault): Promise<DataVault> {
  if (typeof instancia.isClosed === "function" && instancia.isClosed()) {
    console.warn(
      "[RealtimeSyncEngine] DataVault fechado (versionchange de outra aba) — reabrindo o singleton antes de tocar nele.",
    );
    return DataVault.init();
  }
  return instancia;
}

/**
 * Prazo POR CONSULTA da rodada de sincronização (13/11/2026). Rede "pendurada"
 * conecta e não responde: sem prazo, UMA consulta sem resposta segurava a rodada
 * inteira e a trava `_isCatchingUp`, e toda retomada seguinte (voltar à aba,
 * `online`) caía na trava e saía na hora -- o preço antigo ficava na vitrine
 * mesmo com a conexão boa. Estourou = a consulta vira a falha comum
 * `{ data: null, error }`, que o `catchUp` já sabe pular (as outras seguem e a
 * próxima rodada tenta de novo). A resposta tardia da consulta abandonada é
 * descartada: nada a aplica, então ela nunca sobrescreve o que outra rodada
 * gravou depois. Qualquer OUTRA rejeição (a rede lança) segue subindo como
 * sempre subiu.
 */
async function lerComPrazo<T extends { data: unknown; error: unknown }>(
  consulta: PromiseLike<T>,
): Promise<T | { data: null; error: Error }> {
  try {
    return await aguardarComPrazo(
      Promise.resolve(consulta),
      PRAZO_DA_CONSULTA_DA_SINCRONIZACAO_MS,
      () => erroDeConsultaSemResposta(),
    );
  } catch (erro) {
    if (erro instanceof Error && ehConsultaSemResposta(erro)) {
      return { data: null, error: erro };
    }
    throw erro;
  }
}

/**
 * O catálogo E a configuração foram lidos da rede há menos de 60 s? O boot só
 * carimba `store_config` quando a resposta do servidor chegou (nunca pela cópia
 * do aparelho): se a config falhou no boot com a cópia antiga na tela, o
 * StoreContext não insiste, e é esta rodada que a relê. Qualquer dúvida (um dos
 * dois nunca carimbado, relógio que andou para trás, cofre sem `getLastSync` ou
 * que falha) responde "não": a rodada roda como sempre rodou.
 */
async function bootAcabouDeLer(vault: DataVault): Promise<boolean> {
  try {
    if (typeof vault.getLastSync !== "function") return false;
    const [produtos, config] = await Promise.all([
      vault.getLastSync("products"),
      vault.getLastSync("store_config"),
    ]);
    const agora = Date.now();
    const recente = (carimbo: number) => {
      const idade = agora - carimbo;
      return idade >= 0 && idade < JANELA_MINIMA_ENTRE_GATILHOS_MS;
    };
    return recente(produtos) && recente(config);
  } catch {
    return false;
  }
}

export const RealtimeSyncEngine = {
  /**
   * Start listening to ALL monitored tables.
   * Uses a single Supabase Realtime channel with multiple postgres_changes filters.
   * This is more efficient than one channel per table.
   *
   * @param vault — The DataVault instance to apply changes to
   * @param isLeader — Whether this tab is the leader tab
   * @param isAdmin — Whether this user is an admin
   * @param comCanalDeCatalogo — Whether this device may hold the catalog
   *   realtime channel. The StoreContext passes `isAdmin`: only the shop owner
   *   does. Without it (visitor AND logged-in customer) the leader tab opens
   *   NO channel (message-rate cap of the Supabase plan) and the catalog
   *   refreshes via catchUp rounds instead. Default `true` keeps every older
   *   caller opening the channel as before.
   * @returns cleanup function to unsubscribe
   */
  start(
    vault: DataVault,
    isLeader: boolean,
    isAdmin = false,
    comCanalDeCatalogo = true,
  ): () => void {
    // `_connectivityListeners` e `_iniciandoCanal` entram no guarda: sem canal
    // (não é lojista) ou aguardando a saída do canal anterior, um segundo
    // `start()` não pode empilhar ouvintes nem duplicar o canal.
    if (_channel || _iniciandoCanal || _bcListener || _connectivityListeners) {
      console.warn("[RealtimeSyncEngine] Already running. Call stop() first.");
      return () => this.stop();
    }

    console.log(
      `[RealtimeSyncEngine] Starting realtime sync (isLeader: ${isLeader}, isAdmin: ${isAdmin})...`,
    );

    if (isLeader) {
      // Só o LOJISTA abre o canal de catálogo (Black Friday 27/11/2026): cada
      // venda gera 2 alterações (estoque da variação + marca do produto) e
      // cada uma vira mensagem para CADA aparelho conectado; o plano grátis do
      // Supabase limita as mensagens por segundo, e estourar derruba todas as
      // conexões, inclusive a do painel. Visitante e cliente logada se
      // atualizam pelas rodadas de catchUp (subida, volta à aba, `online`),
      // que já passam pela janela mínima abaixo.
      if (comCanalDeCatalogo) {
        const geracaoDesteStart = ++_geracaoDoCanal;
        _iniciandoCanal = true;
        abrirAposSaidaDoCanal(
          NOME_DO_CANAL_DE_SINCRONIZACAO,
          () => geracaoDesteStart === _geracaoDoCanal,
          () => {
            _iniciandoCanal = false;
            // Build a single channel with all table subscriptions
            let channel = supabase.channel(NOME_DO_CANAL_DE_SINCRONIZACAO);

            for (const config of TABLE_CONFIGS) {
              channel = channel.on(
                "postgres_changes",
                {
                  event: "*",
                  schema: "public",
                  table: config.table,
                },
                async (payload: RealtimePostgresChangesPayload<any>) => {
                  if (geracaoDesteStart !== _geracaoDoCanal) return;
                  const eventType = payload.eventType as RealtimeEventType;
                  const raw = payload.new as any;
                  const old = payload.old as any;

                  // 1. Process locally on leader tab
                  await this._applyChangeAndNotify(
                    vault,
                    config,
                    eventType,
                    raw,
                    old,
                  );

                  // 2. Broadcast to secondary tabs
                  if (bc) {
                    bc.postMessage({
                      type: "db_change",
                      table: config.table,
                      eventType,
                      raw,
                      old,
                    });
                  }
                },
              );
            }

            channel.subscribe((status, err) => {
              if (geracaoDesteStart !== _geracaoDoCanal) return;
              if (status === "SUBSCRIBED") {
                console.log(
                  "[RealtimeSyncEngine] ✅ Subscribed to all tables:",
                  TABLE_CONFIGS.map((c) => c.table).join(", "),
                );
                // Perform catch-up on successful subscription (handles reconnects!)
                this.catchUp(vault, isAdmin).catch((err) => {
                  console.error(
                    "[RealtimeSyncEngine] Catch-up failed after subscription/reconnect:",
                    err,
                  );
                });
              } else if (status === "CHANNEL_ERROR") {
                const errMessage =
                  (err as any)?.message ||
                  (typeof (err as any) === "string" ? (err as any) : "");
                const isNormalClose =
                  errMessage.includes("1000") || errMessage.includes("normal");
                const isAbnormalClose =
                  errMessage.includes("1006") ||
                  errMessage.includes("abnormal");
                if (isNormalClose) {
                  console.log(
                    "[RealtimeSyncEngine] Channel closed normally (socket closed: 1000)",
                  );
                } else if (isAbnormalClose) {
                  console.warn(
                    "[RealtimeSyncEngine] Channel closed abnormally (socket closed: 1006). SDK will auto-reconnect.",
                  );
                } else {
                  console.error(
                    "[RealtimeSyncEngine] Channel error:",
                    err?.message || "Unknown",
                  );
                }
              } else if (status === "TIMED_OUT") {
                console.warn(
                  "[RealtimeSyncEngine] Subscription timed out. Supabase Realtime may be unavailable.",
                );
              }
            });

            _channel = channel;
          },
        );
      } else {
        console.log(
          "[RealtimeSyncEngine] Sem canal de catálogo (não é lojista): atualiza ao voltar à aba.",
        );
        // Quem disparava a primeira rodada era o SUBSCRIBED do canal. O boot do
        // StoreContext acabou de ler config, banners, categorias e catálogo:
        // `rodadaInicial` deixa a rodada pular se produtos E config foram
        // carimbados há < 60 s.
        this.catchUp(vault, isAdmin, { rodadaInicial: true }).catch((err) => {
          console.error(
            "[RealtimeSyncEngine] Catch-up inicial (sem canal) falhou:",
            err,
          );
        });
      }

      // Register connectivity/visibility change listeners
      if (typeof window !== "undefined") {
        // realtimeSyncEngine-317: cada volta à aba disparava um catchUp
        // COMPLETO (5 consultas + resumo do catálogo inteiro + detalhes) sem
        // janela mínima — o mutex `_isCatchingUp` só evita rodadas
        // CONCORRENTES, não repetidas. Alternar app/WhatsApp cinco vezes em
        // um minuto (rotina de balcão) eram cinco varreduras completas sem
        // nada ter mudado no servidor. Os dois gatilhos passam agora pela
        // mesma janela: disparou há menos de um minuto, adia — o dado que
        // mudou de verdade não depende da janela (chega pelo websocket, que
        // não passa por aqui) e UMA rodada final, agendada para o fim da
        // janela, cobre o resto (a rede que volta dentro da janela não
        // fica sem rodada). Um só timer: gatilhos seguintes não o empilham.
        let rodadaFinal: ReturnType<typeof setTimeout> | null = null;
        // Sem canal de catálogo: a rodada final pode ter sido pedida por uma aba
        // IRMÃ (a secundária que a pessoa está olhando). Aí a aba da líder
        // costuma estar escondida e o "só se visível" abaixo engoliria o
        // pedido: quem precisa do dado está visível, em outra aba.
        let pedidoDeAbaIrma = false;
        const rodadaPorGatilho = (motivo: string, deAbaIrma = false) => {
          if (deAbaIrma) pedidoDeAbaIrma = true;
          const agora = Date.now();
          const falta =
            JANELA_MINIMA_ENTRE_GATILHOS_MS - (agora - _ultimoGatilhoDeRodada);
          if (falta > 0) {
            console.log(
              `[RealtimeSyncEngine] ${motivo}: última rodada há menos de ${JANELA_MINIMA_ENTRE_GATILHOS_MS / 1000}s — catchUp adiado.`,
            );
            rodadaFinal ??= setTimeout(() => {
              rodadaFinal = null;
              const pedida = pedidoDeAbaIrma;
              pedidoDeAbaIrma = false;
              // Aba escondida: o visibilitychange seguinte cuida da rodada
              // (a não ser que uma aba irmã a tenha pedido).
              if (pedida || document.visibilityState === "visible") {
                _ultimoGatilhoDeRodada = Date.now();
                this.catchUp(vault, isAdmin).catch(() => {});
              }
            }, falta);
            return;
          }
          if (rodadaFinal) clearTimeout(rodadaFinal);
          rodadaFinal = null;
          pedidoDeAbaIrma = false;
          _ultimoGatilhoDeRodada = agora;
          this.catchUp(vault, isAdmin).catch(() => {});
        };

        const handleOnline = () => {
          console.log(
            "[RealtimeSyncEngine] Connection restored (online). Triggering catchUp...",
          );
          rodadaPorGatilho("Conexão restabelecida");
        };

        const handleVisibilityChange = () => {
          if (document.visibilityState === "visible") {
            console.log(
              "[RealtimeSyncEngine] Tab active (visible). Triggering catchUp...",
            );
            rodadaPorGatilho("Aba ativa");
          }
        };

        window.addEventListener("online", handleOnline);
        document.addEventListener("visibilitychange", handleVisibilityChange);

        // Sem canal de catálogo não há o que repassar às abas secundárias:
        // elas pedem a rodada por aqui (ver o ramo secundário) e a líder
        // atende pela MESMA janela e pelo MESMO timer de rodada final, de modo
        // que várias abas pedindo juntas viram uma leitura só. Com canal
        // (lojista) a secundária recebe ao vivo: pedido nenhum é atendido.
        const atenderPedidoDeAbaIrma =
          !comCanalDeCatalogo && bc
            ? (evento: MessageEvent) => {
                if (evento.data?.type !== PEDIDO_DE_RODADA_ENTRE_ABAS) return;
                rodadaPorGatilho("Pedido de aba secundária", true);
              }
            : null;
        if (atenderPedidoDeAbaIrma) {
          bc?.addEventListener("message", atenderPedidoDeAbaIrma);
        }

        _connectivityListeners = () => {
          if (rodadaFinal) clearTimeout(rodadaFinal);
          rodadaFinal = null;
          pedidoDeAbaIrma = false;
          window.removeEventListener("online", handleOnline);
          document.removeEventListener(
            "visibilitychange",
            handleVisibilityChange,
          );
          if (atenderPedidoDeAbaIrma) {
            bc?.removeEventListener("message", atenderPedidoDeAbaIrma);
          }
        };
      }
    } else {
      // Secondary tab: Listen for broadcast events from leader tab
      if (bc) {
        _bcListener = async (event: MessageEvent) => {
          if (!event.data) return;
          const { type, table, eventType, raw, old, data, products, variants } =
            event.data;

          if (type === "db_change") {
            const config = TABLE_CONFIGS.find((c) => c.table === table);
            if (config) {
              await this._applyChangeAndNotify(
                vault,
                config,
                eventType,
                raw,
                old,
              );
            }
          } else if (type === "db_change_bulk") {
            const config = TABLE_CONFIGS.find((c) => c.table === table);
            if (config && Array.isArray(data)) {
              const mapped = data.map((item: any) =>
                config.mapRecord ? config.mapRecord(item) : item,
              );
              await vault.replaceAll(config.store, mapped);
              await vault.setLastSync(config.store);
              // Notify React listeners
              const syncEvent: SyncEvent = {
                table,
                store: config.store,
                eventType: "UPDATE",
              };
              for (const cb of _listeners) {
                cb(syncEvent);
              }
            }
          } else if (type === "db_change_bulk_products") {
            if (Array.isArray(products)) {
              const mappedProducts = products.map((p: any) => {
                const productVariants = (variants || []).filter(
                  (v: any) => v.product_id === p.id,
                );
                return mapProductFromDB({
                  ...p,
                  product_variants: productVariants,
                });
              });

              await vault.putMany("products", mappedProducts);
              await vault.setLastSync("products");

              if (Array.isArray(variants) && variants.length > 0) {
                const variantRecord = TABLE_CONFIGS.find(
                  (c) => c.table === "product_variants",
                );
                if (variantRecord) {
                  const mappedVariants = variants.map((v) =>
                    variantRecord.mapRecord ? variantRecord.mapRecord(v) : v,
                  );
                  await vault.putMany("product_variants", mappedVariants);
                  await vault.setLastSync("product_variants");
                }
              }

              const syncEvent: SyncEvent = {
                table: "produtos",
                store: "products",
                eventType: "UPDATE",
              };
              for (const cb of _listeners) {
                cb(syncEvent);
              }
            }
          }
        };
        bc.addEventListener("message", _bcListener);
        console.log(
          "[RealtimeSyncEngine] Secondary tab listening via BroadcastChannel.",
        );

        // Sem canal de catálogo (visitante ou cliente logada): a líder não tem
        // canal e só refaz o catálogo quando ELA volta à aba; a secundária que
        // a pessoa está olhando ficaria com preço, estoque e banner velhos. Ao
        // voltar à aba (ou à rede) ela NÃO lê o banco: avisa a líder, que roda
        // a rodada pela janela mínima dela e repassa o resultado por este
        // mesmo canal. Com canal (lojista) a líder repassa ao vivo: nada
        // disto liga.
        if (!comCanalDeCatalogo && typeof window !== "undefined") {
          const pedirRodadaALider = (motivo: string) => {
            console.log(
              `[RealtimeSyncEngine] ${motivo} (sem canal de catálogo): pedindo a rodada à aba líder.`,
            );
            try {
              bc.postMessage({ type: PEDIDO_DE_RODADA_ENTRE_ABAS });
            } catch {
              // Canal já fechado (aba em descarte): não há a quem pedir.
            }
          };
          const handleOnline = () => pedirRodadaALider("Conexão restabelecida");
          const handleVisibilityChange = () => {
            if (document.visibilityState === "visible") {
              pedirRodadaALider("Aba ativa");
            }
          };
          window.addEventListener("online", handleOnline);
          document.addEventListener("visibilitychange", handleVisibilityChange);
          _connectivityListeners = () => {
            window.removeEventListener("online", handleOnline);
            document.removeEventListener(
              "visibilitychange",
              handleVisibilityChange,
            );
          };
        }
      }
    }

    return () => this.stop();
  },

  /**
   * Stop all realtime subscriptions and BroadcastChannel listeners.
   */
  stop(): void {
    // K1: qualquer rodada de catchUp que ainda espera a rede ou o cofre passa
    // a ser de uma sessão que acabou -- ela se descarta em vez de gravar (o
    // "Sair" de lojista esvazia o cofre; a resposta atrasada o regravava com
    // o custo dos produtos). A rodada da sessão seguinte, que `start()` dispara
    // logo depois, nasce na geração nova e grava normalmente.
    invalidarGravacoesEmVoo();
    _geracaoDoCanal += 1;
    _iniciandoCanal = false;
    if (_channel) {
      console.log("[RealtimeSyncEngine] Stopping leader realtime sync...");
      const canalParaRemover = _channel;
      _channel = null;
      void registrarSaidaDoCanal(
        NOME_DO_CANAL_DE_SINCRONIZACAO,
        canalParaRemover,
      );
    }
    if (_bcListener && bc) {
      console.log(
        "[RealtimeSyncEngine] Stopping secondary broadcast listener...",
      );
      bc.removeEventListener("message", _bcListener);
      _bcListener = null;
    }
    if (_connectivityListeners) {
      console.log(
        "[RealtimeSyncEngine] Stopping connectivity and visibility listeners...",
      );
      _connectivityListeners();
      _connectivityListeners = null;
    }
  },

  /**
   * Register a callback that's invoked on every sync event.
   * Returns an unsubscribe function.
   */
  onSync(callback: SyncCallback): () => void {
    _listeners.add(callback);
    return () => {
      _listeners.delete(callback);
    };
  },

  /**
   * Apply change to DataVault and notify all listeners.
   */
  async _applyChangeAndNotify(
    vault: DataVault,
    config: TableConfig,
    eventType: RealtimeEventType,
    raw: any,
    old: any,
  ): Promise<void> {
    // Marca na chegada, antes de qualquer await: o resumo em voo pode ser
    // anterior a este evento e não pode tratá-lo como prova de exclusão.
    const produtoTocado =
      config.store === "products"
        ? (raw?.id ?? old?.id)
        : config.store === "product_variants"
          ? (raw?.product_id ?? old?.product_id)
          : undefined;
    if (produtoTocado) _produtosTocados?.add(produtoTocado);

    // dataVault-129: toda borda assíncrona re-resolve o cofre — o handle
    // capturado em start() pode ter sido fechado por um versionchange de
    // outra aba; gravar nele seria InvalidStateError com aviso à tela como
    // se tivesse gravado.
    vault = await cofreVivo(vault);
    // A exclusão de produto deste app é *soft-delete*: `useProducts` grava
    // `deleted_at` com um UPDATE, então a exclusão chega aqui como UPDATE. Sem
    // esta checagem o `case "UPDATE"` daria `vault.put` e gravaria de volta no
    // cofre o produto que a lojista acabou de excluir -- ele reapareceria na
    // vitrine com preço e estoque. Tratar como DELETE (em vez de só pular o
    // `put`) é o que apaga a cópia velha, que já estava no cofre de antes da
    // exclusão. Genérico de propósito: em tabela sem a coluna, `deleted_at` é
    // `undefined` e nada muda.
    const foiExcluidoPorSoftDelete =
      eventType !== "DELETE" && raw?.deleted_at != null;
    const eventoEfetivo: RealtimeEventType = foiExcluidoPorSoftDelete
      ? "DELETE"
      : eventType;

    // O log conta o que o motor FEZ, não o que chegou: numa exclusão o que
    // chega é UPDATE e o que acontece é um apagamento. Sem isto, quem for
    // investigar "por que este produto sumiu" procura um DELETE no console,
    // não acha nenhum, e conclui que o motor não encostou no produto.
    const eventoNoLog = foiExcluidoPorSoftDelete
      ? `${eventType}→DELETE (soft-delete)`
      : eventType;
    console.log(
      `[RealtimeSyncEngine] Applying ${eventoNoLog} on ${config.table} (id: ${raw?.id || old?.id})`,
    );

    try {
      switch (eventoEfetivo) {
        case "INSERT":
        case "UPDATE": {
          if (raw?.id) {
            const mapped = config.mapRecord ? config.mapRecord(raw) : raw;

            // O payload de INSERT/UPDATE em `produtos` é a linha PURA da
            // tabela -- sem `product_variants` embutido, diferente da
            // `vw_produtos_public` que `fetchProducts`/`catchUp` usam. Sem
            // preservar o que já está no cofre, qualquer edição da lojista
            // (mudar nome, preço, o que for) apaga as variações do produto
            // na vitrine: o card volta a permitir "Carrinho" sem escolher
            // variação. Só entra quando o PAYLOAD não trouxe as variações
            // (se um dia vier, o que veio manda) e só há o que preservar se
            // o cofre já tinha o produto -- produto novo grava como veio.
            if (
              config.store === "products" &&
              !Array.isArray((raw as any)?.product_variants)
            ) {
              mapped.estoqueDeBase = mapped.stock;
              await vault.mutate<Product>(
                "products",
                mapped.id,
                (produtoExistente) => {
                  if (produtoExistente?.variants?.length) {
                    mapped.variants = produtoExistente.variants;
                    mapped.stock = estoqueDasAtivas(
                      produtoExistente.variants,
                      mapped.stock,
                    );
                  }
                  return mapped;
                },
              );
            } else {
              await vault.put(config.store, mapped);
            }
            await vault.setLastSync(config.store);

            // Special handling for product_variants updates to update the parent product in 'products' store
            if (config.store === "product_variants") {
              const variant = mapped;
              // A transação única também protege contra o replay de outra
              // aba; uma fila apenas neste motor ainda perderia alterações.
              const product = await vault.mutate<Product>(
                "products",
                variant.productId,
                (product) => {
                  if (!product) return undefined;
                  const variants = product.variants || [];
                  const idx = variants.findIndex((v) => v.id === variant.id);
                  if (idx >= 0) {
                    variants[idx] = variant;
                  } else {
                    variants.push(variant);
                  }
                  product.variants = variants;
                  product.stock = estoqueDasAtivas(
                    variants,
                    product.estoqueDeBase ?? product.stock,
                  );
                  return product;
                },
              );
              if (product) {
                await vault.setLastSync("products");

                // Trigger synthetic 'products' update event to notify UI
                const productsEvent: SyncEvent = {
                  table: "produtos",
                  store: "products",
                  eventType: "UPDATE",
                  newRecord: product,
                };
                for (const cb of _listeners) {
                  try {
                    cb(productsEvent);
                  } catch (e) {
                    console.error(
                      "[RealtimeSyncEngine] Synthetic product listener error:",
                      e,
                    );
                  }
                }
              }
            }
          }
          break;
        }
        case "DELETE": {
          // Num DELETE de verdade o id só vem no `old`; num soft-delete o
          // registro inteiro vem no `raw`.
          const deleteId = old?.id ?? raw?.id;
          if (deleteId) {
            let productId: string | undefined;
            if (config.store === "product_variants") {
              const variant = await vault.getById<any>(
                "product_variants",
                deleteId,
              );
              productId = variant?.productId;
              // Gaveta vazia (a carga inicial só grava "products"): a
              // variação mora na lista do próprio produto.
              if (!productId) {
                const produtos = await vault.getAll<Product>("products");
                productId = produtos.find((p) =>
                  p.variants?.some((v) => v.id === deleteId),
                )?.id;
              }
            }

            await vault.deleteById(config.store, deleteId);
            await vault.setLastSync(config.store);

            // Ao excluir um produto (DELETE real ou soft-delete), limpa também
            // as variantes filhas órfãs no cofre — mesmo comportamento do catchUp.
            if (config.store === "products") {
              const productVariants = await vault.getByIndex<any>(
                "product_variants",
                "by_product_id",
                deleteId,
              );
              let variantesApagadas = 0;
              for (const v of productVariants) {
                if (!v?.id) continue;
                await vault.deleteById("product_variants", v.id);
                variantesApagadas += 1;
              }
              if (variantesApagadas > 0) {
                await vault.setLastSync("product_variants");
              }
            }

            // Special handling for deleting a variant
            if (config.store === "product_variants" && productId) {
              const product = await vault.mutate<Product>(
                "products",
                productId,
                (product) => {
                  if (!product) return undefined;
                  const variants = (product.variants || []).filter(
                    (v) => v.id !== deleteId,
                  );
                  product.variants = variants;
                  product.stock = estoqueDasAtivas(
                    variants,
                    product.estoqueDeBase ?? product.stock,
                  );
                  return product;
                },
              );
              if (product) {
                await vault.setLastSync("products");

                // Trigger synthetic 'products' update event to notify UI
                const productsEvent: SyncEvent = {
                  table: "produtos",
                  store: "products",
                  eventType: "UPDATE",
                  newRecord: product,
                };
                for (const cb of _listeners) {
                  try {
                    cb(productsEvent);
                  } catch (e) {
                    console.error(
                      "[RealtimeSyncEngine] Synthetic product listener error:",
                      e,
                    );
                  }
                }
              }
            }
          }
          break;
        }
      }
    } catch (err) {
      console.error(
        "[RealtimeSyncEngine] Failed to apply eventType on table:",
        eventoNoLog,
        config.table,
        err,
      );
    }

    // Notify all React callbacks
    // No soft-delete a interface é avisada no mesmo formato de um DELETE de
    // verdade: aquele registro não existe mais para quem lê o cofre.
    const event: SyncEvent = {
      table: config.table,
      store: config.store,
      eventType: eventoEfetivo,
      newRecord: foiExcluidoPorSoftDelete ? undefined : raw,
      oldRecord: foiExcluidoPorSoftDelete ? raw : old,
    };

    for (const cb of _listeners) {
      try {
        cb(event);
      } catch (err) {
        console.error("[RealtimeSyncEngine] Listener error:", err);
      }
    }
  },

  /**
   * Run delta synchronization / catch-up reconciliation with Supabase.
   *
   * `opcoes.rodadaInicial` (só a subida SEM canal de catálogo: visitante e
   * cliente): o boot acabou de ler tudo; se os produtos E a configuração foram
   * carimbados há menos de 60 s a rodada não lê nada. Reconexão do canal,
   * volta à aba e `online` chamam sem a opção e rodam completos.
   */
  async catchUp(
    vault: DataVault,
    isAdmin: boolean,
    opcoes?: { rodadaInicial?: boolean },
  ): Promise<void> {
    // K1: a geração é anotada AQUI, antes de qualquer espera. Depois de cada
    // espera e antes de cada escrita no cofre, `caducou()` confere; se o motor
    // parou ou o "Sair" esqueceu o cofre no meio, a rodada se descarta (volta
    // sem gravar e sem avisar a tela). A rodada de uma geração antiga não
    // segura a trava contra a da sessão nova: sem isso, o `start()` da
    // sessão seguinte seria barrado e ficaria sem rodada até o próximo
    // gatilho.
    const geracao = geracaoDoCofre();
    if (_isCatchingUp && _geracaoDaRodada === geracao) return;
    _isCatchingUp = true;
    _geracaoDaRodada = geracao;
    _produtosTocados = new Set();
    const caducou = (): boolean => {
      if (geracaoDoCofre() === geracao) return false;
      console.log(
        "[RealtimeSyncEngine] catchUp descartado: o motor parou ou o cofre foi esquecido (Sair) com a rodada em voo.",
      );
      return true;
    };

    try {
      // A reabertura também fica sob finally para não prender a rodada se falhar.
      vault = await cofreVivo(vault);
      if (caducou()) return;
      // 1ª visita: a config chega antes do catálogo e liga o motor; o cofre
      // ainda está vazio porque a vitrine só grava depois de baixar. Sem esta
      // espera a rodada baixaria o catálogo inteiro uma segunda vez, por id.
      // Espera o download TERMINAR, por mais lento que seja (loja grande no
      // celular passa dos 8 s do prazo antigo); falha da vitrine fecha o
      // registro e a rodada segue como sempre seguiu. Só espera (e só gasta um
      // tique) quando há mesmo um catálogo em voo.
      if (catalogoEmVoo()) {
        await esperarCatalogoEmVoo();
        if (caducou()) return;
      }
      // Depois da espera acima: o boot grava o carimbo no FIM do download.
      if (opcoes?.rodadaInicial) {
        const recente = await bootAcabouDeLer(vault);
        if (caducou()) return;
        if (recente) {
          console.log(
            `[RealtimeSyncEngine] Rodada inicial pulada: o boot leu há menos de ${JANELA_MINIMA_ENTRE_GATILHOS_MS / 1000}s.`,
          );
          return;
        }
      }
      console.log("[RealtimeSyncEngine] 🔄 Running catchUp/reconciliation...");
      const tableSourceConfig = isAdmin ? "store_config" : "v_store_config";
      const productSource = isAdmin ? "produtos" : "vw_produtos_public";

      // Resumo dos produtos (id + ultima_atualizacao), lido em PÁGINAS de
      // 1.000 POR CHAVE: cada página pede as linhas com `id` depois do último
      // lido (`.gt("id", ultimoId).order("id").limit(1000)`), até vir uma
      // página menor que 1.000. O servidor corta cada chamada em 1.000 linhas
      // sem avisar: lido de uma vez só, o resumo de uma loja maior vinha pela
      // metade, e o laço de exclusão (mais abaixo) apagava do aparelho todo
      // produto "ausente" dele. Por POSIÇÃO (`.range`) não serve: se um produto
      // for excluído/pausado entre a página 1 e a 2, a lista encolhe, a linha
      // da fronteira passa para a página anterior e nunca é lida -- um produto
      // vivo pareceria "ausente" e seria apagado do aparelho por engano. Por
      // chave (`id` é uuid, chave primária: ordem total, sem empate) a página
      // seguinte recomeça exatamente depois do último lido, aconteça o que
      // acontecer com as outras linhas. Qualquer falha (rede, chave que não
      // avança, mais de 100 páginas) devolve `data: null` e a reconciliação
      // inteira dos produtos é pulada nesta rodada (nunca se apaga com resumo
      // incompleto).
      const lerResumoDosProdutos = async (): Promise<{
        data: any[] | null;
        error: unknown;
      }> => {
        const todas: any[] = [];
        let depoisDoId: string | null = null;
        for (let pagina = 0; pagina < MAXIMO_DE_PAGINAS; pagina++) {
          let productsQuery = supabase
            .from(productSource as any)
            .select("id, ultima_atualizacao");
          if (isAdmin) {
            productsQuery = productsQuery.is("deleted_at", null);
          }
          if (depoisDoId !== null) {
            productsQuery = productsQuery.gt("id", depoisDoId);
          }
          // Prazo POR PÁGINA: a página pendurada devolve a falha comum abaixo
          // (resumo incompleto = nenhuma exclusão nesta rodada).
          const { data, error } = await lerComPrazo(
            productsQuery.order("id").limit(TAMANHO_DA_PAGINA),
          );
          if (error) return { data: null, error };
          const linhas = (data ?? []) as any[];
          todas.push(...linhas);
          if (linhas.length < TAMANHO_DA_PAGINA) {
            return { data: todas, error: null };
          }
          // Página cheia: tem de haver um último id novo, senão o servidor
          // repetiu a página (ou a linha veio sem id) e o laço não anda.
          const ultimoId: unknown = linhas[linhas.length - 1]?.id;
          if (typeof ultimoId !== "string" || ultimoId === depoisDoId) {
            return {
              data: null,
              error: new Error("A leitura do resumo dos produtos não avançou"),
            };
          }
          depoisDoId = ultimoId;
        }
        // A última página ainda veio cheia: não se sabe se acabou. Devolver o
        // pedaço como se fosse tudo seria o corte silencioso de volta.
        return {
          data: null,
          error: new Error("Lista grande demais para ler de uma vez"),
        };
      };

      // Execute queries in parallel, cada uma com o seu prazo (`lerComPrazo`):
      // uma consulta pendurada não segura as outras nem a trava da rodada.
      const [configResult, categoriesResult, bannersResult, summaryResult] =
        await Promise.all([
          lerComPrazo(
            supabase
              .from(tableSourceConfig as any)
              .select("*")
              .single(),
          ),
          lerComPrazo(supabase.from("categorias").select("*").order("nome")),
          lerComPrazo(supabase.from("banners").select("*").order("order")),
          lerResumoDosProdutos(),
        ]);
      if (caducou()) return;

      // Log queries with errors so they don't fail silently
      if (configResult.error) {
        console.warn(
          "[RealtimeSyncEngine] configResult sync failed:",
          configResult.error,
        );
      }
      if (categoriesResult.error) {
        console.warn(
          "[RealtimeSyncEngine] categoriesResult sync failed:",
          categoriesResult.error,
        );
      }
      if (bannersResult.error) {
        console.warn(
          "[RealtimeSyncEngine] bannersResult sync failed:",
          bannersResult.error,
        );
      }
      if (summaryResult.error) {
        console.warn(
          "[RealtimeSyncEngine] summaryResult sync failed:",
          summaryResult.error,
        );
      }

      // 1. Sync store_config
      const rawConfig = configResult.data;
      if (rawConfig) {
        const configRecord = TABLE_CONFIGS.find(
          (c) => c.table === "store_config",
        );
        if (configRecord) {
          await this._applyChangeAndNotify(
            vault,
            configRecord,
            "UPDATE",
            rawConfig,
            null,
          );
          if (caducou()) return;
          bc?.postMessage({
            type: "db_change",
            table: "store_config",
            eventType: "UPDATE",
            raw: rawConfig,
            old: null,
          });
        }
      }

      // 2. Sync categories (overwrite)
      const rawCategories = categoriesResult.data;
      if (rawCategories) {
        const catRecord = TABLE_CONFIGS.find((c) => c.table === "categorias");
        if (catRecord) {
          const mappedCats = rawCategories.map((raw: any) =>
            catRecord.mapRecord ? catRecord.mapRecord(raw) : raw,
          );
          await vault.replaceAll("categories", mappedCats);
          await vault.setLastSync("categories");
          if (caducou()) return;
          bc?.postMessage({
            type: "db_change_bulk",
            table: "categorias",
            data: rawCategories,
          });
          const event: SyncEvent = {
            table: "categorias",
            store: "categories",
            eventType: "UPDATE",
          };
          for (const cb of _listeners) {
            cb(event);
          }
        }
      }

      // 3. Sync banners (overwrite)
      const rawBanners = bannersResult.data;
      if (rawBanners) {
        const bannerRecord = TABLE_CONFIGS.find((c) => c.table === "banners");
        if (bannerRecord) {
          const mappedBanners = rawBanners
            .filter((b: any) => b.image_url || b.imagem_url)
            .map((raw: any) =>
              bannerRecord.mapRecord ? bannerRecord.mapRecord(raw) : raw,
            );
          await vault.replaceAll("banners", mappedBanners);
          await vault.setLastSync("banners");
          if (caducou()) return;
          bc?.postMessage({
            type: "db_change_bulk",
            table: "banners",
            data: rawBanners,
          });
          const event: SyncEvent = {
            table: "banners",
            store: "banners",
            eventType: "UPDATE",
          };
          for (const cb of _listeners) {
            cb(event);
          }
        }
      }

      // 4. (cupons não são sincronizados para o aparelho -- ver TABLE_CONFIGS)

      // 5. Sync products (delta update + reconciliation of deleted/inactive)
      const serverProductsSummary = summaryResult.data;

      if (serverProductsSummary) {
        const serverSummary = serverProductsSummary as any[];
        const serverIds = new Set(serverSummary.map((p: any) => p.id));
        // dataVault-129: getAllOrThrow, e não getAll. Uma leitura quebrada
        // (conexão fechada por versionchange, store ausente) precisa ABORTAR
        // a rodada — o getAll engolia o throw e devolvia [], que aqui embaixo
        // significaria "o cofre está vazio": TODO o catálogo entraria em
        // outOfDateIds/deletedIds a cada foco da aba. O rejection sobe até o
        // catch do próprio catchUp (log) e o finally libera a trava — sem
        // setLastSync (nada é marcado como sincronizado), sem escrita, sem
        // aviso à tela com estado que o cofre não tem.
        const localProducts = await vault.getAllOrThrow<Product>("products");

        // Defesa em profundidade: a leitura por chave não repete linha (cada
        // página começa depois do último id lido), mas resumo com id repetido
        // -- de onde quer que venha -- não merece confiança para apagar nada:
        // pula as exclusões desta rodada (as inclusões e atualizações abaixo
        // seguem) e a próxima rodada reconcilia.
        const resumoCoerente = serverIds.size === serverSummary.length;
        if (!resumoCoerente) {
          console.warn(
            "[RealtimeSyncEngine] Resumo de produtos com id repetido: exclusões puladas nesta rodada.",
          );
        }

        // Find deleted/inactive items: in local but not on server
        const deletedIds = resumoCoerente
          ? localProducts
              .filter(
                (p) => !serverIds.has(p.id) && !_produtosTocados?.has(p.id),
              )
              .map((p) => p.id)
          : [];
        for (const id of deletedIds) {
          // Outro evento pode chegar enquanto as exclusões anteriores aguardam IDB.
          if (caducou()) return;
          if (_produtosTocados.has(id)) continue;
          await vault.deleteById("products", id);
          // Delete variants for deleted product
          const productVariants = await vault.getByIndex<any>(
            "product_variants",
            "by_product_id",
            id,
          );
          if (caducou()) return;
          for (const v of productVariants) {
            await vault.deleteById("product_variants", v.id);
          }
          bc?.postMessage({
            type: "db_change",
            table: "produtos",
            eventType: "DELETE",
            old: { id },
          });
        }
        if (caducou()) return;
        if (deletedIds.length > 0) {
          await vault.setLastSync("products");
          await vault.setLastSync("product_variants");

          // Sem isto, o `bc.postMessage` acima avisa as OUTRAS abas, mas a
          // própria aba que rodou o catchUp (a única, no celular) nunca sabe
          // que o cofre esvaziou -- a vitrine continua exibindo o produto
          // que a lojista pausou/excluiu até alguém recarregar a página.
          const event: SyncEvent = {
            table: "produtos",
            store: "products",
            eventType: "UPDATE",
          };
          for (const cb of _listeners) {
            cb(event);
          }
        }

        // Find updated or new items
        // P-6 (laudo varredura 01/09): o casamento era
        // `localProducts.find(...)` DENTRO do laço sobre o resumo — O(n×m)
        // a cada foco/retorno de conexão, crescendo com o catálogo. O Map
        // indexa o local UMA vez (O(n+m)). A semântica NÃO muda: mesma
        // chave (`p.id`), e o `if (!map.has(...))` preserva o
        // primeiro-achado do `.find` no (inexistente em produção) caso de
        // id repetido. NÃO cortar o resumo num `.limit()` sem continuar: o
        // pedaço causaria falso-sync (produto fora do resumo pareceria
        // excluído) — o resumo de 2 colunas é leve de propósito. O teto de
        // 1.000 linhas do servidor tem o mesmo efeito: por isso o resumo é
        // lido INTEIRO em páginas por chave (`lerResumoDosProdutos`, no começo
        // do método), cada uma com `.limit(1000)` e a seguinte a partir do
        // último id.
        const localPorId = new Map<string, Product>();
        for (const p of localProducts) {
          if (!localPorId.has(p.id)) localPorId.set(p.id, p);
        }
        const outOfDateIds: string[] = [];
        for (const serverProd of serverSummary) {
          const localProd = localPorId.get(serverProd.id);
          if (!localProd) {
            outOfDateIds.push(serverProd.id);
          } else {
            const localTime = new Date(
              localProd.updatedAt || localProd.createdAt,
            ).getTime();
            const serverRaw =
              serverProd.ultima_atualizacao || serverProd.created_at;
            const serverTime = serverRaw
              ? new Date(serverRaw).getTime()
              : Number.NaN;
            // Os dois carimbos vêm da mesma coluna `ultima_atualizacao` do
            // banco (gravada por gatilho com `now()` = início da transação):
            // não há diferença de relógio a tolerar, e numa disputa pela última
            // unidade a 2ª compra pode ficar a < 1 s da 1ª ou até com carimbo
            // menor. Carimbo ausente ou inválido continua ignorado como antes.
            if (
              Number.isFinite(serverTime) &&
              Number.isFinite(localTime) &&
              serverTime !== localTime
            ) {
              outOfDateIds.push(serverProd.id);
            }
          }
        }

        // Produtos descartados na rodada anterior voltam à fila, mesmo que o
        // horário do cache já alcance o do servidor.
        const jaNaFila = new Set(outOfDateIds);
        for (const id of _produtosParaReconciliar) {
          if (!serverIds.has(id)) {
            _produtosParaReconciliar.delete(id);
          } else if (!jaNaFila.has(id)) {
            outOfDateIds.push(id);
          }
        }

        if (outOfDateIds.length > 0) {
          // Espelha o filtro que `productsQuery` já aplica na consulta de
          // RESUMO, no começo deste mesmo método. Entre as duas idas à rede
          // existe uma janela: se um produto for excluído (soft-delete) nesse
          // intervalo, buscar sem este filtro traz de volta um registro já com
          // `deleted_at` preenchido -- e o `putMany` o grava no cofre como se
          // estivesse vivo. A view `vw_produtos_public` já filtra por conta
          // própria e não expõe a coluna, então o filtro só entra no ramo admin.
          //
          // realtimeSyncEngine-955: o `.in("id", [...])` é montado em LOTES de
          // 100 ids. Cada UUID custa ~37 caracteres na query string; o resumo
          // de onde nasce `outOfDateIds` é lido por inteiro, sem `.limit()` (um
          // limite causaria falso-sync), então uma loja com algumas centenas de
          // produtos e cofre vazio (primeiro boot, purge de versão) passava de
          // 8 KB de linha de requisição num GET único — 414/431 no gateway, a
          // falha morria no console e o cofre NUNCA recebia nada pelo catchUp.
          // Erro num lote não descarta os outros: os lotes que chegaram são
          // gravados e marcados com setLastSync; o que faltou tenta de novo na
          // próxima rodada (o resumo dele continua desatualizado).
          const TAMANHO_DO_LOTE_DE_IDS = 100;
          const rawProducts: any[] = [];
          let lotesComErro = 0;
          for (
            let inicio = 0;
            inicio < outOfDateIds.length;
            inicio += TAMANHO_DO_LOTE_DE_IDS
          ) {
            const lote = outOfDateIds.slice(
              inicio,
              inicio + TAMANHO_DO_LOTE_DE_IDS,
            );
            let detailQuery = supabase
              .from(
                isAdmin ? "vw_produtos_admin" : ("vw_produtos_public" as any),
              )
              .select(
                // realtimeSyncEngine-952: MESMA PORTA E MESMA LITERAL do
                // `fetchProducts` (StoreContext) — um esquema só. A view
                // resolve `custo` por `is_admin()` e traz `codigo_barras`
                // sem ninguém precisar lembrar de coluna em lista. A lista
                // escolhida a dedo que morava aqui (laudo #2 do PR #395,
                // nascida porque `*` na TABELA pedia `custo` com SELECT
                // negado ao authenticated) aposentou: toda coluna nova
                // precisava entrar nela à mão, e o esquecimento era
                // silencioso — o `putMany` SOBRESCREVE o registro do cofre,
                // então cada catchUp regravava o produto sem o campo que
                // ficou fora da lista (custo sumia; metade do catálogo com
                // custo, metade sem, dependendo de quem gravou por último).
                "*, product_variants(*)",
              )
              .in("id", lote);
            if (isAdmin) {
              detailQuery = detailQuery.is("deleted_at", null);
            }
            // Prazo por lote: o lote sem resposta conta como perdido (o `continue`
            // abaixo) e a rodada segue, em vez de prender a trava.
            const { data: rawDoLote, error: erroDoLote } =
              await lerComPrazo(detailQuery);
            // K1: a resposta (com custo, no ramo admin) chegou depois do Sair
            // ou da parada do motor -- nenhum lote dela vai ao cofre.
            if (caducou()) return;
            // Laudo #2: o catchup de detalhes não pode engolir falha em
            // silêncio — loga, conta o lote como perdido e segue para o
            // próximo (-955): um lote que falha não derruba os que chegaram.
            if (erroDoLote || !rawDoLote) {
              lotesComErro += 1;
              console.error(
                "[RealtimeSync] Falha no catchup de detalhes de produtos (lote de %d ids):",
                lote.length,
                erroDoLote?.message,
              );
              continue;
            }
            rawProducts.push(...rawDoLote);
          }
          if (lotesComErro > 0) {
            console.error(
              "[RealtimeSync] Catchup de detalhes: %d de %d lote(s) falharam — os demais foram gravados; a próxima rodada tenta os que faltaram.",
              lotesComErro,
              Math.ceil(outOfDateIds.length / TAMANHO_DO_LOTE_DE_IDS),
            );
          }

          if (rawProducts.length > 0) {
            const variantRecord = TABLE_CONFIGS.find(
              (c) => c.table === "product_variants",
            );

            // O realtime pode ter gravado um valor mais novo durante a busca.
            // Esses produtos e suas variações não são gravados agora e voltam
            // à fila da próxima rodada (`_produtosParaReconciliar`).
            const livre = (id: string) => {
              if (!_produtosTocados?.has(id)) return true;
              _produtosParaReconciliar.add(id);
              return false;
            };
            const produtosParaGravar = rawProducts.filter((p: any) =>
              livre(p.id),
            );
            const mappedProducts = produtosParaGravar.map((p: any) =>
              mapProductFromDB(p),
            );

            await vault.putMany("products", mappedProducts);
            await vault.setLastSync("products");
            // O Sair pode cair enquanto o cofre grava os produtos: as
            // variações (e o aviso às outras abas) não vão atrás.
            if (caducou()) return;
            for (const p of produtosParaGravar) {
              if (_produtosTocados?.has(p.id)) {
                _produtosParaReconciliar.add(p.id);
              } else {
                _produtosParaReconciliar.delete(p.id);
              }
            }

            // Reavalia depois do await: um evento pode ter chegado enquanto o
            // cofre gravava os produtos.
            const allVariants = produtosParaGravar
              .flatMap((p: any) => p.product_variants || [])
              .filter((v: any) => livre(v.product_id));
            if (allVariants.length > 0 && variantRecord) {
              const mappedVariants = allVariants.map((v: any) =>
                variantRecord.mapRecord ? variantRecord.mapRecord(v) : v,
              );
              await vault.putMany("product_variants", mappedVariants);
              await vault.setLastSync("product_variants");
              // O aviso às outras abas leva os produtos (com custo) e elas
              // gravariam no cofre -- depois do Sair, nada disso sai.
              if (caducou()) return;
            }

            // Broadcast bulk update to other tabs: só o que não foi tocado.
            const produtosParaAvisar = produtosParaGravar.filter((p: any) =>
              livre(p.id),
            );
            const variantesParaAvisar = allVariants.filter((v: any) =>
              livre(v.product_id),
            );
            bc?.postMessage({
              type: "db_change_bulk_products",
              products: produtosParaAvisar,
              variants: variantesParaAvisar,
            });

            // Trigger sync events
            const event: SyncEvent = {
              table: "produtos",
              store: "products",
              eventType: "UPDATE",
            };
            for (const cb of _listeners) {
              cb(event);
            }
          }
        }
      }
      console.log("[RealtimeSyncEngine] ✅ CatchUp complete.");
    } catch (err) {
      console.error(
        "[RealtimeSyncEngine] Catch-up error:",
        err ??
          new Error("Unknown error during catch-up (null/undefined rejection)"),
      );
    } finally {
      // Só solta o que é desta rodada: se a de uma geração nova já assumiu a
      // trava (e o seu conjunto de produtos tocados), este `finally` tardio
      // não pode derrubá-la.
      if (_geracaoDaRodada === geracao) {
        _produtosTocados = null;
        _isCatchingUp = false;
      }
    }
  },

  /**
   * Check if the engine is currently running.
   */
  isRunning(): boolean {
    return _channel !== null || _bcListener !== null;
  },

  /**
   * Get the list of monitored table names.
   */
  getMonitoredTables(): string[] {
    return TABLE_CONFIGS.map((c) => c.table);
  },
};
