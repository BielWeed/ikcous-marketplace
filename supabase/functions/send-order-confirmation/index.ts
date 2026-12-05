// @ts-nocheck
/**
 * send-order-confirmation — manda ao CLIENTE o comprovante do pedido dele
 * (PEDIDO-070, #106).
 *
 * QUEM CHAMA
 *   O navegador, logo depois de o pedido nascer, sem esperar a resposta. O
 *   corpo so' carrega `orderId`: nome, itens, valores e endereco sao lidos aqui
 *   do banco com service role. Ninguem de fora injeta texto no e-mail de
 *   ninguem — mesma regra da notify-new-order.
 *
 * ESTE ARQUIVO É SÓ O INVÓLUCRO HTTP (redesenho, 25/08/2026)
 *   O miolo (reserva, leitura, montagem do e-mail, envio, liberação em
 *   falha) mora em `_shared/comprovante.ts` — `webhook-mercadopago` importa
 *   e chama ESSA função direto, sem passar por aqui. Ver o cabeçalho
 *   daquele arquivo para o porquê (três correções na mesma porta HTTP, a
 *   última entalando uma chave legada, foram o sinal de que a porta era o
 *   problema, não o contrato dela). Este arquivo só faz o que é
 *   inerentemente HTTP: ler o corpo da requisição, validar a forma do
 *   `orderId` recebido de fora, validar a sessão no Auth e conferir dono/admin
 *   atual antes do envio, e traduzir o desfecho em `Response`.
 *
 * A TRAVA CONTRA E-MAIL REPETIDO MORA NO BANCO
 *   `reivindicar_email_de_confirmacao` faz um UPDATE condicional atomico e
 *   devolve true so' para a PRIMEIRA chamada. Navegador repete — dois toques,
 *   recarregar, StrictMode montando duas vezes — e cada invocacao desta funcao
 *   e um processo novo, sem memoria da anterior; contador em memoria aqui nao
 *   seguraria nada. E o custo de repetir nao e cosmetico: a conta de Gmail da
 *   loja entrega no maximo 500 mensagens por dia (migration 20261700000000), e
 *   um laco esgota a cota e derruba tambem o codigo de verificacao de todo
 *   mundo pelo resto do dia.
 *
 * POR QUE NAO HA JANELA DE TEMPO, AO CONTRARIO DA notify-new-order
 *   La a janela de 15 min existe porque o push pode ser disparado infinitas
 *   vezes para o mesmo pedido. Aqui a reserva ja limita a UMA mensagem por
 *   pedido, para sempre — que e uma trava estritamente mais forte. Somar uma
 *   janela so' criaria um caso em que o cliente legitimo fica sem comprovante
 *   porque a rede dele demorou.
 *
 * O QUE ESTE E-MAIL NAO DIZ
 *   Nada que o sistema nao cumpra. Sem prazo de entrega, sem "envio expresso",
 *   sem promessa de troca — a release 1.4.0 inteira existiu para tirar essas
 *   frases da tela, e reintroduzi-las por e-mail seria o mesmo defeito com
 *   outro veiculo. Campo que falta simplesmente nao aparece, em vez de virar
 *   palpite: e a mesma regra do PR #231, que tirou do codigo a cidade cravada.
 *
 * IDENTIDADE DA LOJA VEM DO BANCO
 *   Nome e cidade saem de `store_config`. Este repositorio e o molde que se
 *   clona: o que for cravado aqui viaja para toda loja que existir.
 */
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { type DesfechoComprovante, enviarComprovantePedido } from "../_shared/comprovante.ts";
import { adminAtualDaSessao } from "../_shared/admin-atual.ts";
import { avisarSeOTetoDaLojaFoiAtingido } from "../_shared/aviso-do-teto-de-comprovante.ts";
import { comTempoLimite } from "../_shared/email-da-loja.ts";
import { codigoSeguroDoErro } from "../_shared/erro-seguro.ts";
import { lerJsonLimitado } from "../_shared/ler-json-limitado.ts";
import { readKey } from "../_shared/webpush.ts";

/** Teto de bytes do corpo JSON recebido de fora (proteção contra OOM/CPU). */
const LIMITE_CORPO_BYTES = 32 * 1024;
/** Teto por consulta ao Auth ou PostgREST antes de falhar fechado. */
export const TEMPO_LIMITE_CONSULTA_MS = 5_000;

export {
  assuntoDoEmail,
  emailDoCliente,
  htmlDoPedido,
  linhasDosItens,
  mascarar,
} from "../_shared/comprovante.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const pareceUuid = (valor: unknown): boolean =>
  typeof valor === "string" && UUID.test(valor);

type DesfechoDaResposta =
  | DesfechoComprovante
  | { ok: false; motivo: "pedido_invalido" | "payload_grande" };

const statusPorMotivo: Record<Extract<DesfechoDaResposta, { ok: false }>["motivo"], number> = {
  envio_falhou: 502,
  sem_remetente: 502,
  pedido_invalido: 400,
  payload_grande: 413,
  sem_pedido: 200,
  sem_destinatario: 200,
  ja_enviado: 200,
  teto_diario: 200,
  pagamento_nao_confirmado: 200,
  pedido_cancelado: 200,
};

export function montarResposta(desfecho: DesfechoDaResposta): Response {
  const status = desfecho.ok ? 200 : statusPorMotivo[desfecho.motivo];
  return new Response(JSON.stringify(desfecho), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const emTeste =
  Deno.mainModule.endsWith("_test.ts") ||
  Deno.mainModule.endsWith("_test.js") ||
  Deno.mainModule.includes("index_test");

/**
 * INFRA-260 (#126), última das sete funções migradas para `readKey`: no dia
 * em que as chaves LEGADAS do Supabase forem desligadas,
 * `Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")` volta undefined e
 * `createClient(url, undefined!)` — ou `createClient(url, "")`, já que
 * `readKey` nunca lança e cai para "" quando nenhuma das duas variáveis
 * existe (ver o comentário dela em `_shared/webpush.ts`) — lança
 * "supabaseKey is required.". Por isso o `createClient` fica dentro de um
 * try: sem ele, o throw escaparia o handler inteiro como um 500 cru, sem o
 * JSON que `montarResposta` produz, e o comprovante do pedido pararia de
 * sair sem ninguém perceber — e-mail que não chega não reclama.
 *
 * `deps.supabase` é injetável para o teste alcançar este caminho sem SMTP
 * nem banco de verdade — mesmo padrão que `criar-pagamento/index.ts` já usa.
 */
export async function handler(
  req: Request,
  deps: {
    supabase?: ReturnType<typeof createClient>;
    adminAtual?: (authorization: string | null) => Promise<string | null>;
    enviarComprovante?: typeof enviarComprovantePedido;
    avisarTeto?: typeof avisarSeOTetoDaLojaFoiAtingido;
    fetchImpl?: typeof fetch;
    /** Só o teste encurta; em produção vale `TEMPO_LIMITE_CONSULTA_MS`. */
    tempoLimiteConsultaMs?: number;
  } = {},
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const leitura = await lerJsonLimitado(req, LIMITE_CORPO_BYTES);
  if (!leitura.ok) {
    if (leitura.erro === "payload_grande") {
      return montarResposta({ ok: false, motivo: "payload_grande" });
    }
    return montarResposta({ ok: false, motivo: "pedido_invalido" });
  }
  const corpo = leitura.dados as Record<string, unknown> | null;
  const orderId = corpo?.orderId;
  if (!pareceUuid(orderId)) {
    return montarResposta({ ok: false, motivo: "pedido_invalido" });
  }

  const tempoLimiteMs = deps.tempoLimiteConsultaMs ?? TEMPO_LIMITE_CONSULTA_MS;

  let supabase: ReturnType<typeof createClient>;
  if (deps.supabase) {
    supabase = deps.supabase;
  } else {
    try {
      supabase = createClient(
        Deno.env.get("SUPABASE_URL"),
        readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
        deps.fetchImpl ? { global: { fetch: deps.fetchImpl } } : {},
      );
    } catch (err) {
      console.error(
        "send-order-confirmation: falha ao criar o client do Supabase:",
        codigoSeguroDoErro(err),
      );
      // Reusa "envio_falhou" — o mesmo motivo que `_shared/comprovante.ts`
      // já emite para outra falha de infraestrutura (leitura do pedido),
      // em vez de inventar uma categoria nova para esta.
      return montarResposta({ ok: false, motivo: "envio_falhou" });
    }
  }

  const recusar = (status: number) => new Response(
    JSON.stringify({ ok: false, motivo: "nao_autorizado" }),
    { status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );

  // O teto diário recusou o comprovante: a cliente já lê isso na tela, e a LOJISTA precisa saber também (um aviso por dia,
  // só se o motivo foi o teto da loja; ver `_shared/aviso-do-teto-de-comprovante.ts`). Nunca lança e nunca muda a resposta.
  const responder = async (desfecho: DesfechoComprovante) => {
    if (!desfecho.ok && desfecho.motivo === "teto_diario") {
      try {
        await (deps.avisarTeto ?? avisarSeOTetoDaLojaFoiAtingido)({ supabase });
      } catch {
        console.error("send-order-confirmation: aviso do teto de comprovantes falhou (não fatal)");
      }
    }
    return montarResposta(desfecho);
  };

  // A PORTA DA VISITANTE (lote 579, migration 20261656000000). Quem compra sem
  // conta não tem sessão: a tela "Pedido recebido!" grava o e-mail dela pela
  // RPC `informar_email_da_visitante` e chama esta edge com `comoVisitante:
  // true` e o id COMPLETO do pedido, que só existe no navegador de quem
  // comprou (para fora sai só "#" + 6 letras). Sem Auth a consultar: a
  // capacidade é o id. Só pedido de visitante (sem conta, da loja online, não
  // pago pelo app) — o mesmo recorte da RPC; ausente e alheio têm a MESMA
  // resposta. A reserva é a `reivindicar_comprovante_da_visitante`, que
  // respeita o teto diário de e-mails MESMO com o pedido pago (o e-mail novo
  // nunca come a cota do código de login), e o destinatário continua vindo do
  // banco, no miolo. Só `=== true` abre: qualquer outro valor segue a porta de
  // sempre, que não muda.
  if (corpo?.comoVisitante === true) {
    let pedido;
    try {
      const lido = await comTempoLimite(
        Promise.resolve(
          supabase
            .from("marketplace_orders")
            .select("user_id, canal, payment_method")
            .eq("id", orderId)
            .maybeSingle(),
        ),
        tempoLimiteMs,
      );
      if (lido.error) return montarResposta({ ok: false, motivo: "envio_falhou" });
      pedido = lido.data;
    } catch {
      return montarResposta({ ok: false, motivo: "envio_falhou" });
    }
    if (
      !pedido ||
      pedido.user_id != null ||
      pedido.canal !== "online" ||
      pedido.payment_method === "online"
    ) {
      return recusar(403);
    }
    const desfecho = await (deps.enviarComprovante ?? enviarComprovantePedido)({
      supabase,
      orderId,
      reivindicacao: "reivindicar_comprovante_da_visitante",
    });
    return await responder(desfecho);
  }

  const authorization = req.headers.get("Authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return recusar(401);
  let user: { id?: string } | null = null;
  try {
    // getUser consulta o Auth; decodificar o JWT não valida a sessão.
    const { data, error } = await comTempoLimite(
      Promise.resolve(supabase.auth.getUser(token)),
      tempoLimiteMs,
    );
    if (error || !data?.user?.id) return recusar(401);
    user = data.user;
  } catch {
    return recusar(401);
  }

  let pedido: { user_id?: string | null } | null = null;
  try {
    const { data, error: erroPedido } = await comTempoLimite(
      Promise.resolve(
        supabase.from("marketplace_orders").select("user_id").eq("id", orderId).maybeSingle(),
      ),
      tempoLimiteMs,
    );
    if (erroPedido) return montarResposta({ ok: false, motivo: "envio_falhou" });
    pedido = data;
  } catch {
    return montarResposta({ ok: false, motivo: "envio_falhou" });
  }

  // Ausente e alheio têm a mesma resposta: não revela se o UUID existe.
  if (!pedido) return recusar(403);
  if (pedido.user_id !== user.id) {
    try {
      const adminAtual = deps.adminAtual ?? ((header: string | null) =>
        adminAtualDaSessao(header, {
          url: Deno.env.get("SUPABASE_URL") ?? "",
          chavePublica: readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"),
          chaveDeServico: readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
          fetchImpl: deps.fetchImpl,
          rotulo: "[send-order-confirmation]",
        }));
      const adminId = await comTempoLimite(
        Promise.resolve(adminAtual(authorization)),
        tempoLimiteMs,
      );
      if (adminId !== user.id) return recusar(403);
    } catch {
      return recusar(401);
    }
  }

  // O backend existente importa o miolo diretamente (efeitos-do-pagamento);
  // não precisa abrir uma exceção de service role na porta pública.
  const desfecho = await (deps.enviarComprovante ?? enviarComprovantePedido)({ supabase, orderId });
  return await responder(desfecho);
}

if (!emTeste) {
  serve((req: Request) => handler(req));
}
