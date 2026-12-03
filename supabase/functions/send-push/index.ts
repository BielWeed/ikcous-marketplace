// @ts-nocheck
/**
 * send-push — dispara Web Push para as inscrições do marketplace.
 *
 * Exige que QUEM CHAMA seja admin AGORA (`_shared/admin-atual.ts`): valida a
 * sessão no Auth e confere 'admin' em `profiles.role` E em
 * `app_metadata.role`. É o canal do painel ("avisar meus clientes"), não
 * um canal que o site do cliente possa acionar — um pedido de convidado nunca
 * consegue chamar esta função. Quando o disparo precisa nascer do checkout, o
 * caminho é a `notify-new-order` (PEDIDO-020, #89), que não pede admin e valida
 * o pedido do lado do servidor.
 *
 * POR QUE ESTE ARQUIVO FOI REESCRITO (PUSH-010, #80)
 *
 * A versão anterior chamava `webpush.sendNotification(...)`. Essa função NÃO
 * EXISTE em `jsr:@negrel/webpush@0.3.0`. Os exports da biblioteca são
 * ApplicationServer, PushMessageError, PushSubscriber, Urgency,
 * exportVapidKeys, generateVapidKeys e importVapidKeys — conferido com
 * `deno eval "const m = await import('jsr:@negrel/webpush@0.3.0')"` e coberto
 * pelo primeiro teste de `index_test.ts`.
 *
 * Ou seja: toda chamada estourava `TypeError: webpush.sendNotification is not a
 * function`. O `Promise.allSettled` engolia, e a resposta era
 * `{ success: true, total }` com HTTP 200. O admin via toast verde
 * "Notificação enviada para N dispositivos" e o histórico gravava N — com N
 * entregas reais igual a zero, sempre.
 *
 * O que aquela reescrita trouxe:
 *   1. Usa a API que a biblioteca de fato tem: ApplicationServer + subscribe +
 *      pushTextMessage.
 *   2. Carrega as chaves VAPID de verdade, aceitando os dois formatos possíveis.
 *   3. Responde com contagem VERDADEIRA: enviados, falharam e o motivo agrupado.
 *   4. Só apaga inscrição em 404/410 lendo `PushMessageError.response.status`.
 *
 * ONDE ESSE MIOLO MORA AGORA (PEDIDO-020, #89)
 *
 * As funções acima saíram deste arquivo para `../_shared/webpush.ts`, porque a
 * `notify-new-order` precisa das mesmas. Elas são REEXPORTADAS logo abaixo, e
 * por isso o `index_test.ts` continua importando tudo de `./index.ts` sem uma
 * linha alterada. Se você veio pelo teste, o código está em `_shared`.
 *
 * A PUSH-030 (#38) FOI RESPONDIDA em 05/08/2026: `VAPID_PUBLIC_KEY` e
 * `VAPID_PRIVATE_KEY` existem no ambiente desde 09/03/2026, em base64url cru, e
 * a pública bate com a `VITE_VAPID_PUBLIC_KEY` do front. O canal é real.
 */
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.3.0";
import { adminAtualDaSessao } from "../_shared/admin-atual.ts";
import {
  base64UrlParaBytes,
  bytesParaBase64Url,
  carregarChavesVapid,
  classificarFalha,
  corsHeaders,
  endpointResumido,
  enviarParaInscritos,
  jwkDoParVapidCru,
  readKey,
  resumir,
} from "../_shared/webpush.ts";

// Reexport para o `index_test.ts`, que importa tudo de `./index.ts` desde a
// PUSH-010. Manter esta lista é a condição de a extração para `_shared` não
// ter custado nenhum teste.
export {
  base64UrlParaBytes,
  bytesParaBase64Url,
  carregarChavesVapid,
  classificarFalha,
  endpointResumido,
  enviarParaInscritos,
  jwkDoParVapidCru,
  resumir,
};

// ---------------------------------------------------------------------------
// Paginação e orçamento de tempo (index-133)
//
// O broadcast ("avisar todo mundo") fazia `select('*')` em `push_subscriptions`
// sem `.limit()` e mandava os lotes de `enviarParaInscritos` em série dentro do
// mesmo handler HTTP, sem teto de tempo. Com a base de inscritos pequena isso
// nunca doeu; no dia que a loja crescer pra alguns milhares, a soma dos lotes
// pode ultrapassar o tempo de execução da edge function — a function é
// cortada NO MEIO, sem responder nada, e quem disparou a campanha não fica
// sabendo quantos dispositivos ficaram sem tentativa (só o que já tivesse
// sido processado entraria num resumo que nunca chega a sair).
//
// A correção fica em peças pequenas e testáveis sem banco nem rede:
// `enviarPaginasComOrcamentoDeTempo` processa `push_subscriptions` página a
// página (lê 200 → envia em lotes de 20 via `enviarComOrcamentoDeTempo` sob
// relógio único de 50 s iniciado antes da 1ª leitura → adia o DELETE das
// inscrições mortas 404/410 para depois do fim da paginação, evitando deslocar
// `.range()` e pular clientes ativos). `paginarTudo` segue exportada por
// compatibilidade com os testes existentes.
// ---------------------------------------------------------------------------

const TAMANHO_DA_PAGINA_DE_LEITURA = 200;
const TAMANHO_DO_LOTE_DE_ENVIO = 20;
const ORCAMENTO_DE_TEMPO_MS = 50_000;
export const LIMITE_CORPO_BYTES = 256 * 1024;

function ehObjetoPlano(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function normalizarTokenManual(item: unknown) {
  if (!ehObjetoPlano(item)) {
    return { endpoint: "", p256dh: undefined, auth: undefined };
  }
  const keys = ehObjetoPlano(item.keys) ? item.keys : undefined;
  return {
    endpoint: typeof item.endpoint === "string" ? item.endpoint : "",
    p256dh: keys?.p256dh || item.p256dh,
    auth: keys?.auth || item.auth,
  };
}

/**
 * Lê o corpo JSON da requisição por streaming com teto rígido de bytes
 * (`Content-Length` + contagem real por chunk em `req.body.getReader()`).
 * Cancela o stream assim que o limite é ultrapassado, sem acumular o resto
 * em memória nem depender de `Content-Length` honesto.
 */
export async function lerCorpoJsonLimitado(
  req: Request,
  limiteBytes: number = LIMITE_CORPO_BYTES,
): Promise<
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "grande_demais" | "invalido" }
> {
  const contentLengthRaw = req.headers.get("content-length");
  if (contentLengthRaw !== null) {
    const trimmed = contentLengthRaw.trim();
    if (/^\d+$/.test(trimmed) && Number(trimmed) > limiteBytes) {
      await req.body?.cancel().catch(() => {});
      return { ok: false, motivo: "grande_demais" };
    }
  }

  if (!req.body) {
    return { ok: false, motivo: "invalido" };
  }

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = req.body.getReader();
  } catch {
    return { ok: false, motivo: "invalido" };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > limiteBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, motivo: "grande_demais" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, motivo: "invalido" };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader já liberado
    }
  }

  const combinado = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combinado.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const texto = new TextDecoder().decode(combinado);
    return { ok: true, valor: JSON.parse(texto) };
  } catch {
    return { ok: false, motivo: "invalido" };
  }
}

// ---------------------------------------------------------------------------
// Validade do aviso (TTL, RFC 8030 §5.2) por tipo — lote 204, 26/10/2026
//
// O push service guarda o aviso enquanto o aparelho está desligado e o entrega
// quando ele volta. Sem TTL a biblioteca manda 28 dias: a cliente que ligava o
// celular dias depois recebia "Saiu para entrega" de um pedido já entregue, e
// a campanha de um fim de semana chegava semanas depois. O status do pedido
// vale 24 h; a campanha (e todo aviso sem o tipo do pedido, como o teste do
// aparelho) vale 3 dias. A urgência NÃO muda (fica a normal de sempre), e o
// formato do que vai ao aparelho também não. Os avisos de DINHEIRO ao lojista
// não passam por aqui (`OPCOES_DE_AVISO_AO_LOJISTA`, em `_shared/webpush.ts`,
// seguem com o TTL padrão de 28 dias, de propósito).
// ---------------------------------------------------------------------------

export const TTL_DO_STATUS_DO_PEDIDO_S = 24 * 60 * 60;
export const TTL_DA_CAMPANHA_S = 3 * 24 * 60 * 60;

/** `data.type === "order_status"`: o aviso é sobre UM pedido, de UMA pessoa. */
export function ehAvisoDeStatusDoPedido(data: unknown): boolean {
  return (
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    (data as { type?: unknown }).type === "order_status"
  );
}

/** `data.type === "order_status"` (o que o painel de pedidos manda) vale 24 h; o resto, 3 dias. */
export function opcoesDeEnvioDoAviso(data: unknown): { ttl: number } {
  const tipo =
    data !== null && typeof data === "object" && !Array.isArray(data)
      ? (data as { type?: unknown }).type
      : undefined;
  return {
    ttl: tipo === "order_status" ? TTL_DO_STATUS_DO_PEDIDO_S : TTL_DA_CAMPANHA_S,
  };
}

/**
 * Chama `buscarPagina(offset, tamanho)` até ela devolver uma página vazia ou
 * menor que `tamanho` (fim dos dados), acumulando tudo num array só.
 *
 * Mantida exportada por compatibilidade com os testes unitários existentes; o
 * `handler` usa `enviarPaginasComOrcamentoDeTempo` para streaming página a
 * página dentro do orçamento de 50 s, sem acumular a tabela inteira em RAM.
 */
export async function paginarTudo(
  buscarPagina: (offset: number, tamanho: number) => Promise<any[]>,
  tamanhoDaPagina: number = TAMANHO_DA_PAGINA_DE_LEITURA,
): Promise<any[]> {
  const tudo: any[] = [];
  let offset = 0;
  for (;;) {
    const pagina = await buscarPagina(offset, tamanhoDaPagina);
    if (!pagina || pagina.length === 0) break;
    tudo.push(...pagina);
    if (pagina.length < tamanhoDaPagina) break;
    offset += tamanhoDaPagina;
  }
  return tudo;
}

/**
 * Manda `inscricoes` em fatias de `tamanhoDoLote` (cada fatia é UM
 * `Promise.all` dentro de `enviarParaInscritos` — concorrência limitada ao
 * tamanho da fatia), mas para de abrir fatia nova assim que
 * `agora() - inicio` passar de `orcamentoMs`.
 *
 * O prazo também limita a espera da fatia em voo: envio pendurado conta
 * como falha temporária, e inscrições de fatias que não chegaram a abrir
 * voltam contadas em `naoTentados`.
 *
 * `agora` é injetado para o teste controlar o relógio sem `setTimeout` real.
 */
export async function enviarComOrcamentoDeTempo({
  servidor,
  inscricoes,
  mensagem,
  aoDetectarMorta,
  rotulo = "push",
  tamanhoDoLote = TAMANHO_DO_LOTE_DE_ENVIO,
  orcamentoMs = ORCAMENTO_DE_TEMPO_MS,
  tempoLimitePorEnvioMs = 10_000,
  agora = () => Date.now(),
  // Repassado a cada envio (`pushTextMessage(mensagem, opcoesDeEnvio)`);
  // `{}` é o padrão de sempre da biblioteca (normal, 28 dias).
  opcoesDeEnvio = {},
}: any): Promise<{ itens: any[]; naoTentados: number }> {
  const inicio = agora();
  const prazoFinalMs = Date.now() + orcamentoMs;
  const itens: any[] = [];
  let i = 0;
  for (; i < inscricoes.length; i += tamanhoDoLote) {
    const restanteMs = Math.min(
      orcamentoMs - (agora() - inicio),
      prazoFinalMs - Date.now(),
    );
    if (restanteMs <= 0) break;
    const lote = inscricoes.slice(i, i + tamanhoDoLote);
    const itensDoLote = await enviarParaInscritos({
      servidor,
      inscricoes: lote,
      mensagem,
      aoDetectarMorta,
      rotulo,
      tamanhoDoLote: lote.length,
      tempoLimitePorEnvioMs,
      prazoFinalMs: Math.min(prazoFinalMs, Date.now() + restanteMs),
      opcoesDeEnvio,
    });
    itens.push(...itensDoLote);
  }
  return { itens, naoTentados: Math.max(inscricoes.length - i, 0) };
}

async function esperarRemocaoComLimite<T>(
  operacao: () => PromiseLike<T>,
  ms: number,
): Promise<T> {
  if (ms <= 0) {
    throw new Error("tempo esgotado ao remover inscrição morta");
  }
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    const promessa = Promise.resolve().then(operacao);
    promessa.catch(() => {});
    return await Promise.race([
      promessa,
      new Promise<never>((_, reject) => {
        temporizador = setTimeout(
          () => reject(new Error("tempo esgotado ao remover inscrição morta")),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(temporizador);
  }
}

/**
 * Processa páginas de inscrições sob um ÚNICO relógio de orçamento iniciado
 * ANTES da primeira leitura: lê uma página (`tamanhoDaPagina`), envia em
 * lotes de `tamanhoDoLote` dentro do tempo restante e só busca a próxima
 * página se ainda houver orçamento. Evita acumular todas as páginas em RAM
 * antes de começar a enviar e respeita o limite de 50 s da ponta ao fim.
 *
 * A remoção de inscrições mortas (`404`/`410`) via `aoDetectarMorta` fica
 * ADIADA para depois do loop de leitura das páginas: deletar linhas durante
 * a paginação `.range(offset, ...)` encolheria a tabela e faria a página
 * seguinte pular silenciosamente clientes ativos na fronteira do offset.
 */
export async function enviarPaginasComOrcamentoDeTempo({
  buscarPagina,
  obterServidor,
  mensagem,
  aoDetectarMorta,
  rotulo = "push",
  tamanhoDaPagina = TAMANHO_DA_PAGINA_DE_LEITURA,
  tamanhoDoLote = TAMANHO_DO_LOTE_DE_ENVIO,
  orcamentoMs = ORCAMENTO_DE_TEMPO_MS,
  tempoLimitePorEnvioMs = 10_000,
  agora = () => Date.now(),
  opcoesDeEnvio = {},
}: any): Promise<{
  itens: any[];
  naoTentados: number;
  totalLido: number;
  tempoEsgotado: boolean;
}> {
  const inicio = agora();
  const prazoFinalRealMs = Date.now() + orcamentoMs;
  const tempoRestanteMs = () =>
    Math.min(
      orcamentoMs - (agora() - inicio),
      prazoFinalRealMs - Date.now(),
    );

  const itens: any[] = [];
  const itensMortos: any[] = [];
  let naoTentados = 0;
  let totalLido = 0;
  let tempoEsgotado = false;
  let servidor: any = null;
  let offset = 0;

  for (;;) {
    if (tempoRestanteMs() <= 0) {
      tempoEsgotado = true;
      break;
    }

    const pagina = await buscarPagina(offset, tamanhoDaPagina);
    if (!pagina || pagina.length === 0) break;

    totalLido += pagina.length;

    if (tempoRestanteMs() <= 0) {
      naoTentados += pagina.length;
      tempoEsgotado = true;
      break;
    }

    if (!servidor) {
      servidor = await obterServidor();
    }

    const restanteParaEnvio = tempoRestanteMs();
    if (restanteParaEnvio <= 0) {
      naoTentados += pagina.length;
      tempoEsgotado = true;
      break;
    }

    // Não passa `aoDetectarMorta` durante a paginação: DELETE inline deslocaria
    // os offsets de `.range()` e pularia clientes ativos na próxima página.
    const resultadoDaPagina = await enviarComOrcamentoDeTempo({
      servidor,
      inscricoes: pagina,
      mensagem,
      rotulo,
      tamanhoDoLote,
      orcamentoMs: restanteParaEnvio,
      tempoLimitePorEnvioMs,
      agora,
      opcoesDeEnvio,
    });

    for (const item of resultadoDaPagina.itens) {
      itens.push(item);
      if (!item.ok && (item.status === 404 || item.status === 410)) {
        itensMortos.push(item);
      }
    }
    naoTentados += resultadoDaPagina.naoTentados;

    if (resultadoDaPagina.naoTentados > 0) {
      tempoEsgotado = true;
      break;
    }

    if (pagina.length < tamanhoDaPagina) break;
    offset += tamanhoDaPagina;
  }

  if (aoDetectarMorta && itensMortos.length > 0) {
    for (const item of itensMortos) {
      const restanteParaRemocao = tempoRestanteMs();
      if (restanteParaRemocao <= 0) break;
      const limiteDaRemocao = Math.min(
        tempoLimitePorEnvioMs,
        restanteParaRemocao,
      );
      try {
        const resultado = await esperarRemocaoComLimite<
          { error?: unknown } | void
        >(
          () => aoDetectarMorta(item.endpoint),
          limiteDaRemocao,
        );
        if (resultado && resultado.error != null) throw resultado.error;
        item.removida = true;
      } catch (erroDaRemocao) {
        console.error(
          `${rotulo}: falhou ao remover inscrição morta`,
          endpointResumido(item.endpoint),
          erroDaRemocao,
        );
      }
    }
  }

  return { itens, naoTentados, totalLido, tempoEsgotado };
}

// ---------------------------------------------------------------------------
// Handler — exportado (auditoria L3, 12/10/2026) para o teste exercitar a
// porta de admin de ponta a ponta; o corpo é o mesmo que vivia dentro do
// `serve(...)`.
// ---------------------------------------------------------------------------

const emTeste =
  Deno.mainModule.endsWith("_test.ts") ||
  Deno.mainModule.endsWith("_test.js") ||
  Deno.mainModule.includes("index_test");

// Só recusas deliberadas com texto fixo podem atravessar a fronteira HTTP.
class ErroPublicoDoEnvio extends Error {}

export async function handler(
  req: Request,
  opcoes?: {
    orcamentoMs?: number;
    tamanhoDaPagina?: number;
    agora?: () => number;
  },
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ ok: false, error: "Método não permitido." }),
      {
        status: 405,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
          Allow: "POST, OPTIONS",
        },
      },
    );
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      console.error("send-push: Missing Authorization header");
      throw new ErroPublicoDoEnvio("Missing Authorization header");
    }

    // O admin de AGORA (auditoria L3, 12/10/2026): a regra mora em
    // `_shared/admin-atual.ts`, a MESMA de `estornar-pagamento` — sessão
    // validada no Auth e papel 'admin' em `profiles.role` E em
    // `app_metadata.role`. Papéis contraditórios (rebaixado em uma fonte só)
    // não mandam push em nome da loja. Sessão inválida e quem não é admin
    // recebem a mesma recusa (antes, a sessão inválida dizia
    // "Not authenticated"; nenhuma tela lê o texto — o painel mostra a falha).
    const adminId = await adminAtualDaSessao(authHeader, {
      url: Deno.env.get("SUPABASE_URL") ?? "",
      chavePublica: readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"),
      chaveDeServico: readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
      rotulo: "send-push:",
    });
    if (!adminId) {
      throw new ErroPublicoDoEnvio("Unauthorized: Admin access required");
    }

    const leitura = await lerCorpoJsonLimitado(req, LIMITE_CORPO_BYTES);
    if (!leitura.ok && leitura.motivo === "grande_demais") {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Corpo da requisição excede o limite permitido.",
        }),
        {
          status: 413,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }
    if (!leitura.ok || !ehObjetoPlano(leitura.valor)) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Não foi possível enviar a notificação.",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }
    const payload = leitura.valor;
    const { title, body, url, targetUserId, tokens, data } = payload;

    // `tokens` presente e não-nulo que NÃO é array nunca pode cair no `else`
    // que lê `push_subscriptions` e dispara broadcast global para a loja.
    if (tokens !== undefined && tokens !== null && !Array.isArray(tokens)) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Não foi possível enviar a notificação.",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const mensagem = JSON.stringify({
      title,
      body,
      url: url || "/",
      data: data || null,
    });
    const opcoesDeEnvio = opcoesDeEnvioDoAviso(data);
    const orcamentoMs = opcoes?.orcamentoMs ?? ORCAMENTO_DE_TEMPO_MS;
    const tamanhoDaPagina =
      opcoes?.tamanhoDaPagina ?? TAMANHO_DA_PAGINA_DE_LEITURA;
    const agora = opcoes?.agora ?? (() => Date.now());

    // Falha aqui é falha da REQUISIÇÃO inteira, não de um dispositivo: sem
    // chave não há o que tentar. Por isso sobe para o catch e vira 400.
    const criarServidorVapid = async () => {
      const vapidKeys = await carregarChavesVapid(
        Deno.env.get("VAPID_PUBLIC_KEY"),
        Deno.env.get("VAPID_PRIVATE_KEY"),
      );
      return await webpush.ApplicationServer.new({
        // O push service usa este contato para avisar de problema com a
        // aplicação. `mailto:admin@example.org` era o valor fixo do código
        // antigo; virou configurável, com o mesmo default para não mudar
        // comportamento sem medir.
        contactInformation:
          Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.org",
        vapidKeys,
      });
    };

    let itens: any[] = [];
    let naoTentados = 0;
    let totalLido = 0;
    let tempoEsgotado = false;

    if (Array.isArray(tokens)) {
      const inscricoes = tokens.map(normalizarTokenManual);
      totalLido = inscricoes.length;
      console.log(
        `send-push: ${title} (alvo: ${targetUserId || "todos"}, inscrições: ${totalLido})`,
      );
      if (totalLido === 0) {
        return new Response(
          JSON.stringify({
            ok: true,
            total: 0,
            enviados: 0,
            falharam: 0,
            removidas: 0,
            naoTentados: 0,
            falhas: [],
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const servidor = await criarServidorVapid();
      // Tokens manuais não vieram de `push_subscriptions`: não passa
      // `aoDetectarMorta`, evitando DELETE no banco a partir de lista externa.
      const resultado = await enviarComOrcamentoDeTempo({
        servidor,
        inscricoes,
        mensagem,
        rotulo: "send-push",
        tamanhoDoLote: TAMANHO_DO_LOTE_DE_ENVIO,
        orcamentoMs,
        agora,
        opcoesDeEnvio,
      });
      itens = resultado.itens;
      naoTentados = resultado.naoTentados;
      tempoEsgotado = naoTentados > 0;
    } else {
      // Aviso de STATUS DE PEDIDO sem destinatário nunca vai para todos: o
      // texto ("Seu pedido #X agora está: ...") é de UMA pessoa. Campanha do
      // admin sem alvo continua indo para todos (não tem `data.type`).
      if (!targetUserId && ehAvisoDeStatusDoPedido(data)) {
        throw new ErroPublicoDoEnvio(
          "Aviso de status de pedido exige o destinatário (targetUserId): sem ele iria para todos os clientes",
        );
      }

      // Streaming página-a-página sob o orçamento de 50 s (T22-01): projeta
      // apenas as colunas usadas, preserva `.order("id")` + `.range()` em
      // passos de 200 e envia cada página em lotes de 20 antes de ler a
      // seguinte, interrompendo a leitura se o orçamento acabar.
      const resultado = await enviarPaginasComOrcamentoDeTempo({
        buscarPagina: async (offset: number, tamanho: number) => {
          let query = supabaseClient
            .from("push_subscriptions")
            .select("id, endpoint, p256dh, auth")
            .order("id", { ascending: true })
            .range(offset, offset + tamanho - 1);
          if (targetUserId) query = query.eq("user_id", targetUserId);
          const { data: linhas, error: subError } = await query;
          if (subError) throw subError;
          return linhas || [];
        },
        obterServidor: criarServidorVapid,
        mensagem,
        rotulo: "send-push",
        tamanhoDaPagina,
        tamanhoDoLote: TAMANHO_DO_LOTE_DE_ENVIO,
        orcamentoMs,
        agora,
        opcoesDeEnvio,
        aoDetectarMorta: (endpoint: string) =>
          supabaseClient
            .from("push_subscriptions")
            .delete()
            .eq("endpoint", endpoint),
      });
      itens = resultado.itens;
      naoTentados = resultado.naoTentados;
      totalLido = resultado.totalLido;
      tempoEsgotado = resultado.tempoEsgotado;

      console.log(
        `send-push: ${title} (alvo: ${targetUserId || "todos"}, inscrições: ${totalLido})`,
      );

      if (totalLido === 0 && !tempoEsgotado) {
        return new Response(
          JSON.stringify({
            ok: true,
            total: 0,
            enviados: 0,
            falharam: 0,
            removidas: 0,
            naoTentados: 0,
            falhas: [],
          }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    const resumo = resumir(itens);
    console.log(
      `send-push: ${resumo.enviados} entregues, ${resumo.falharam} falharam, ${resumo.removidas} inscrições removidas, ${naoTentados} não tentadas (orçamento de tempo)`,
    );

    // HTTP 200 mesmo com falha parcial, e de propósito: o `functions.invoke`
    // do supabase-js transforma qualquer status fora de 2xx em `error` e
    // esconde o corpo dentro de error.context. Quem precisa dos números é o
    // admin — então os números vêm no corpo, e quem decide o que mostrar é a
    // tela. `ok` é falso quando ninguém recebeu.
    return new Response(
      JSON.stringify({
        ok: resumo.enviados > 0,
        ...resumo,
        naoTentados,
        ...(tempoEsgotado ? { parcial: true, tempoEsgotado: true } : {}),
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error: unknown) {
    console.error("send-push: erro na requisição", error);
    const mensagem = error instanceof ErroPublicoDoEnvio
      ? error.message
      : "Não foi possível enviar a notificação.";
    return new Response(JSON.stringify({ ok: false, error: mensagem }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}

// `(req) => handler(req)`, e não `serve(handler)`: o `serve` do std passa um
// segundo argumento (ConnInfo), e o handler pode ganhar costura de teste nele.
if (!emTeste) serve((req: Request) => handler(req));
