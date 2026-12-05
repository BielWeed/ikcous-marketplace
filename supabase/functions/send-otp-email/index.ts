// @ts-nocheck
/**
 * send-otp-email — manda o codigo de verificacao de pedido de convidado.
 *
 * QUEM CHAMA, E POR QUE MUDOU (#161 + #86)
 *   Ate 19/08/2026: tela -> RPC -> INSERT -> gatilho -> net.http_post -> aqui.
 *   O `net.http_post` ENFILEIRA e envia DEPOIS do commit, entao a RPC voltava
 *   antes de qualquer coisa acontecer e a tela dizia "codigo enviado" sem que
 *   ninguem jamais tivesse sabido o resultado. Nao era descuido: o banco era
 *   incapaz de saber.
 *
 *   Agora: tela -> aqui -> RPC v2 (service role) -> SMTP -> resposta.
 *   A resposta desta funcao e' o que a tela usa para decidir o que dizer.
 *
 * O QUE PROTEGE ESTA FUNCAO
 *   O portao de JWT do Supabase (`verify_jwt = true` no config.toml). A chave
 *   anon do app passa por ele — medido em 19/08/2026 — e e' isso que filtra
 *   trafego de fora do projeto. O segredo compartilhado do caminho antigo
 *   (OTP_TRIGGER_SECRET, lido do Vault pelo gatilho) deixou de existir junto
 *   com o gatilho, e com ele saiu a aceitacao de service_role no header, que
 *   era uma chave do projeto inteiro trafegando para mandar um e-mail.
 *
 *   Contra abuso de cota, o freio esta' na propria RPC v2: uma mensagem por
 *   PEDIDO a cada 60 segundos. Sem ele, um laco esgota as ~100 mensagens
 *   diarias da conta de Gmail da loja e nenhum cliente recebe codigo no resto
 *   do dia.
 *
 * POR QUE OS CODIGOS HTTP SAO ESTES
 *   200 -> a tela pode agir: ou os dados nao conferem (a pessoa corrige), ou o
 *          codigo saiu ha pouco (a pessoa espera). Nenhum dos dois e' falha.
 *   502 -> a loja falhou. Nao ha nada que quem compra possa corrigir.
 *   400 -> o corpo da requisicao veio malformado. Nao e' caso de cliente.
 *   Enfiar os tres num 400 obrigaria a tela a ler texto de erro para adivinhar
 *   qual foi.
 */
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { comTempoLimite, resolverRemetente } from "../_shared/email-da-loja.ts";
import { codigoSeguroDoErro } from "../_shared/erro-seguro.ts";
import { lerJsonLimitado } from "../_shared/ler-json-limitado.ts";
import { escaparHtml } from "../_shared/pedido.ts";
import { enviarEmail } from "../_shared/smtp.ts";
// PEDIDO-07 (INFRA-260, #126): mesma migração que webhook-mercadopago,
// reconciliar-pagamentos, notify-new-order e send-push já fizeram — lê a
// chave NOVA (SUPABASE_SECRET_KEYS) e cai para a LEGADA
// (SUPABASE_SERVICE_ROLE_KEY) enquanto as duas coexistirem. Sem isto, no dia
// em que a legada for desligada, o login por código de e-mail para junto.
import { readKey } from "../_shared/webpush.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

/** Mascara para log. O endereco inteiro de quem compra nunca vai para o log. */
export function mascarar(email: string): string {
  const partes = String(email ?? "").split("@");
  if (partes.length !== 2) return "***";
  const [nome, dominio] = partes;
  const mascarado =
    nome.length > 2 ? `${nome[0]}***${nome[nome.length - 1]}` : "***";
  return `${mascarado}@${dominio}`;
}

const NOME_PADRAO_DA_LOJA = "Nossa loja";
const BANCO_MS = 700;
/** Teto de bytes do corpo JSON recebido de fora (proteção contra OOM/CPU). */
const LIMITE_CORPO_BYTES = 16 * 1024;
/** Teto de espera pela RPC generate_order_otp_v2 antes de falhar fechado. */
export const TEMPO_LIMITE_RPC_MS = 5_000;
/** Orçamento TOTAL do envio SMTP do OTP (conexão, saudação, login e envio). */
export const ORCAMENTO_DO_ENVIO_MS = 10_000;

/**
 * O nome da loja vem do banco (`store_config`), como no e-mail de login
 * (`auth-send-email`): este repositorio e' o molde que se clona por cliente, e
 * nada de loja e' cravado aqui. Sem nome (ou banco lento), "Nossa loja": a
 * falta da identidade nunca impede o codigo de sair. Caracteres de controle
 * viram espaco (o nome vai no assunto).
 */
export async function nomeDaLoja(supabase: any): Promise<string> {
  try {
    const { data, error } = await comTempoLimite(
      Promise.resolve(supabase.from("store_config").select("store_name").limit(1).maybeSingle()),
      BANCO_MS,
    );
    if (!error && typeof data?.store_name === "string") {
      const nome = Array.from(data.store_name, (c: string) =>
        c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c
      ).join("").trim();
      if (nome) return nome;
    }
  } catch { /* Identidade indisponivel nao impede o codigo. */ }
  return NOME_PADRAO_DA_LOJA;
}

/** O corpo do e-mail. Sem cidade nem nome cravados: o nome da loja vem de fora. */
export function htmlDoCodigo(codigo: string, nome: string = NOME_PADRAO_DA_LOJA): string {
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; border: 1px solid #e4e4e7; border-radius: 24px; color: #18181b;">
      <p style="font-size: 16px; line-height: 22px; color: #09090b; margin: 0 0 8px; font-weight: 700;">${escaparHtml(nome)}</p>
      <p style="font-size: 14px; line-height: 20px; color: #3f3f46; margin: 0 0 24px; font-weight: 500;">
        Você pediu para acompanhar seu pedido. Use o código abaixo para continuar:
      </p>
      <div style="background-color: #f4f4f5; border: 1px solid #e4e4e7; padding: 20px; text-align: center; border-radius: 16px; font-size: 32px; font-weight: 900; letter-spacing: 8px; color: #09090b; font-family: monospace; margin-bottom: 24px;">
        ${codigo}
      </div>
      <p style="font-size: 11px; line-height: 16px; color: #a1a1aa; text-align: center; margin: 0; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;">
        Este código vale por até 15 minutos. Reenviar o e-mail não renova esse prazo.
        Se não foi você, ignore este e-mail.
      </p>
    </div>
  `;
}

export function montarResposta(desfecho): Response {
  const status = desfecho.ok
    ? 200
    : desfecho.motivo === "envio_falhou" || desfecho.motivo === "sem_remetente"
      ? 502
      : desfecho.motivo === "payload_grande"
        ? 413
        : desfecho.motivo === "pedido_invalido"
          ? 400
          : 200;
  return new Response(JSON.stringify(desfecho), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Teto do e-mail: o maximo do formato (RFC 5321). */
const TETO_DO_EMAIL = 254;
/** Teto do WhatsApp: folga larga sobre "+55 (11) 90000-0000" com mascara. */
const TETO_DO_WHATSAPP = 32;
/** Teto do fragmento: o UUID inteiro (36). A RPC casa o FIM do id
 * (`id::text ILIKE '%' || fragmento`), entao nada maior casa pedido nenhum. */
const TETO_DO_FRAGMENTO = 36;

/** Texto, dentro do teto e sem caractere de controle (C0 e DEL, a mesma
 * regra de `nomeDaLoja`). */
function campoDeTextoValido(valor: unknown, teto: number): valor is string {
  if (typeof valor !== "string" || valor.length > teto) return false;
  for (let i = 0; i < valor.length; i++) {
    const c = valor.charCodeAt(i);
    if (c < 32 || c === 127) return false;
  }
  return true;
}

const emTeste =
  Deno.mainModule.endsWith("_test.ts") ||
  Deno.mainModule.endsWith("_test.js") ||
  Deno.mainModule.includes("index_test");

/**
 * O miolo da funcao, exportado para os testes alcancarem o fluxo inteiro (o
 * corpo vivia dentro do `serve`, so' coberto pela prova no ar). `deps` e' a
 * costura de teste; em producao ninguem passa nada.
 *
 * O REMETENTE (14/10/2026): o Gmail que a lojista cadastrou no painel ou, na
 * falta dele, o do ambiente (`_shared/email-da-loja.ts`). Resolvido UMA vez e
 * ANTES de gravar codigo nenhum — o comentario da falha fechada abaixo continua
 * valendo. Sem o painel cadastrado, o caminho e' o de sempre: SMTP_USER e
 * SMTP_PASSWORD do ambiente.
 */
export async function handler(
  req: Request,
  deps: {
    supabase?: any;
    resolverRemetente?: typeof resolverRemetente;
    enviarEmail?: typeof enviarEmail;
    /** Só o teste encurta; em produção vale `ORCAMENTO_DO_ENVIO_MS`. */
    orcamentoDoEnvioMs?: number;
    /** Só o teste encurta; em produção vale `TEMPO_LIMITE_RPC_MS`. */
    tempoLimiteRpcMs?: number;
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
  const email = corpo?.email;
  const whatsapp = corpo?.whatsapp;
  const orderFragment = corpo?.orderFragment;
  if (!email || !whatsapp || !orderFragment) {
    return montarResposta({ ok: false, motivo: "pedido_invalido" });
  }
  // LOTE-708 (29/11/2026): tipo e tamanho ANTES da RPC. Objeto, número ou
  // `\u0000` chegavam ao Postgres, que falhava, e a resposta virava o 502
  // "envio_falhou" de quando a LOJA falha. A recusa é de formato (regra
  // pública, antes de qualquer leitura): não diz se o pedido existe.
  if (
    !campoDeTextoValido(email, TETO_DO_EMAIL) ||
    !campoDeTextoValido(whatsapp, TETO_DO_WHATSAPP) ||
    !campoDeTextoValido(orderFragment, TETO_DO_FRAGMENTO)
  ) {
    return montarResposta({ ok: false, motivo: "pedido_invalido" });
  }

  const supabase =
    deps.supabase ??
    createClient(
      Deno.env.get("SUPABASE_URL"),
      readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
    );

  // Falha fechada ANTES de gravar codigo nenhum. Gerar um codigo que nao vai
  // ser enviado deixaria a pessoa esperando um e-mail que nao existe, e ainda
  // queimaria a janela de 60 s do freio — ela sairia daqui sem codigo E sem
  // poder tentar de novo.
  const remetente = await (deps.resolverRemetente ?? resolverRemetente)(
    supabase,
  );
  if (remetente.origem === "nenhum") {
    console.error("send-otp-email: SMTP nao configurado nesta loja");
    return montarResposta({ ok: false, motivo: "sem_remetente" });
  }

  let data: any;
  let error: any;
  try {
    const resultadoRpc = await comTempoLimite(
      Promise.resolve(
        supabase.rpc("generate_order_otp_v2", {
          p_email: email,
          p_whatsapp: whatsapp,
          p_order_fragment: orderFragment,
        }),
      ),
      deps.tempoLimiteRpcMs ?? TEMPO_LIMITE_RPC_MS,
    );
    data = resultadoRpc?.data;
    error = resultadoRpc?.error;
  } catch (erro) {
    console.error("send-otp-email: RPC falhou:", codigoSeguroDoErro(erro));
    return montarResposta({ ok: false, motivo: "envio_falhou" });
  }

  if (error) {
    console.error("send-otp-email: RPC falhou:", codigoSeguroDoErro(error));
    return montarResposta({ ok: false, motivo: "envio_falhou" });
  }

  if (!data?.ok) {
    if (data?.motivo === "muito_recente") {
      return montarResposta({
        ok: false,
        motivo: "muito_recente",
        espereSegundos: Number(data.espere_segundos ?? 60),
      });
    }
    if (data?.motivo === "bloqueado_ate_expirar") {
      return montarResposta({ ok: false, motivo: "bloqueado_ate_expirar" });
    }
    return montarResposta({ ok: false, motivo: "nao_confere" });
  }

  try {
    const loja = await nomeDaLoja(supabase);
    const prazoFinalMs = performance.now() +
      (deps.orcamentoDoEnvioMs ?? ORCAMENTO_DO_ENVIO_MS);
    await (deps.enviarEmail ?? enviarEmail)(
      {
        para: data.email,
        assunto: `Seu código de verificação — ${loja}`,
        html: htmlDoCodigo(data.otp_code, loja),
      },
      remetente,
      { prazoFinalMs },
    );
  } catch (e) {
    // O código já está gravado; não apagamos após uma falha de SMTP.
    // Depois dos 60 s, o reenvio pode usar o mesmo código pelo prazo que
    // restar, desde que ele não esteja bloqueado.
    console.error(
      `send-otp-email: envio falhou para ${mascarar(data.email)}: ${e?.message}`,
    );
    return montarResposta({ ok: false, motivo: "envio_falhou" });
  }

  console.log(`send-otp-email: enviado para ${mascarar(data.email)}`);
  return montarResposta({ ok: true });
}

if (!emTeste) {
  serve((req: Request) => handler(req));
}
