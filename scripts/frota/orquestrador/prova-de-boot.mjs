/**
 * prova-de-boot.mjs — a prova de que UMA edge function recém-publicada sobe
 * (29/11/2026, tarefa 11 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * É a prova que se fazia à mão na 1.5.252 (plano-publicar-2245), sem
 * credencial e sem efeito: uma chamada INOFENSIVA que só atravessa os imports
 * e para na validação do NOSSO código, e os logs da function desde o deploy.
 *
 *   1. a chamada: POST com corpo JSON quebrado (PEDIDO_INOFENSIVO). A function
 *      só responde depois de carregar os imports, então a resposta de
 *      validação DELA (o status e o campo de CHAMADAS_INOFENSIVAS) prova que
 *      ela subiu. Nunca payload que envie e-mail, cobre, mude pedido ou
 *      dispare push: o corpo quebrado para todas antes do banco.
 *   2. os logs desde o deploy, lidos DEPOIS da chamada e de uma espera
 *      (ESPERA_DOS_LOGS_MS): a function sobe na primeira requisição, então
 *      antes da chamada não há boot nenhum para dar erro. OPCIONAIS (decisão
 *      da hub, 01/12/2026): sem `lerLogs` a prova vale pela RESPOSTA — o
 *      padrão das releases 1.5.252–1.5.256, porque o Supabase devolve o
 *      erro de boot na própria resposta (503 BOOT_ERROR, 5xx).
 *   3. o segredo que a resposta não separa (SEGREDOS_EXIGIDOS, hoje só a
 *      auth-send-email: sem SEND_EMAIL_HOOK_SECRET ela responde o mesmo 500
 *      da recusa): o NOME tem de estar na lista de segredos da loja
 *      (`listarSegredos`, o `supabase secrets list` — só nomes, nunca o
 *      digest nem o valor). Achado 3 da revisão Opus, 01/12/2026.
 *
 * O QUE DEVOLVE: { ok: true, evidencia } ou { ok: false, motivo, evidencia }:
 *   BOOT                    5xx na chamada (BOOT_ERROR do gateway ou erro da
 *                           própria function) que não é a resposta de
 *                           validação DELA (só a auth-send-email valida com
 *                           500, de corpo próprio), ou "boot error" nos logs;
 *   SEGREDO_AUSENTE         a function subiu, mas falta o segredo no ambiente
 *                           (reconciliar-pagamentos, 503 com o JSON dela;
 *                           auth-send-email, o nome fora da lista de
 *                           segredos da loja, ou o log `segredo_ausente`
 *                           desde a publicação): também para a loja;
 *   SEGREDOS_NAO_LIDOS      a lista de segredos não se leu (comando falhou,
 *                           saída ilegível, sem leitor) — INCERTO;
 *   GATEWAY                 404 do gateway, ou resposta com a cara do
 *                           gateway (o 401 do verify_jwt sem chave);
 *   RESPOSTA_ESTRANHA       HTML, texto, JSON quebrado, 2xx (passou da
 *                           validação!) ou um 4xx que não é o da function;
 *   TIMEOUT                 a function não respondeu no prazo do transporte
 *                           (FALHOU, como o BOOT);
 *   CHAMADA_FALHOU          a chamada não voltou (rede) — INCERTO;
 *   LOGS_NAO_LIDOS          os logs não se leram: sem eles, não há prova;
 *   SEM_CHAMADA_INOFENSIVA  a function não tem chamada inofensiva conhecida
 *                           (FUNCTIONS_SEM_CHAMADA_INOFENSIVA): nada é chamado.
 *
 * INCERTO (MOTIVOS_INCERTOS: a rede, a resposta ilegível) não diz se a
 * function subiu: quem roda a frota sai com o código 3.
 *
 * `chamar` e `lerLogs` são injetados: `chamar({ ref, funcao, verifyJwt,
 * metodo, corpo })` → { status, headers (Map ou objeto), corpo (texto) } ou
 * LANÇA sem resposta (TimeoutError = TIMEOUT). O transporte real é
 * chamarPelaRede: a URL da function da loja, com a chave PÚBLICA da vitrine
 * (o inventário do portão) só quando `verifyJwt` é true (sem ela o gateway
 * responde 401 antes da function subir); chave que não é pública recusa
 * antes da rede, e nenhuma é gravada.
 * `lerLogs({ ref, funcao, desdeMs })` → lista de { quando?, mensagem } ou de
 * textos. `listarSegredos({ ref })` → os NOMES dos segredos da loja (o real
 * é listarSegredosPeloSupabase), ou LANÇA.
 */

import { execFile } from "node:child_process";
import {
  TETO_ESPERA_RETENTATIVA_MS,
  extrairRetryAfterDeTexto,
  falhaDeComandoEhTransitoria,
  lerRetryAfterMsDeErro,
} from "../publicar-release.mjs";

/** Toda chamada inofensiva: POST com JSON quebrado. */
export const PEDIDO_INOFENSIVO = Object.freeze({
  metodo: "POST",
  corpo: "{",
});

/** Espera entre a chamada e a leitura dos logs (a ingestão não é instantânea; não medido). */
export const ESPERA_DOS_LOGS_MS = 15_000;

/**
 * A resposta de validação de cada function ao PEDIDO_INOFENSIVO, lida no
 * código (29/11/2026): o status, o campo do JSON dela (e o valor, quando o
 * campo sozinho não separa) e um trecho do index.ts que a produz — o teste
 * confere que o trecho continua lá. As com verify_jwt = true recebem a chave
 * pública, que não é sessão: as que conferem o admin antes do corpo
 * (credenciais-mercado-pago, credenciais-email, send-push) recusam por isso, e
 * a recusa é delas.
 */
export const CHAMADAS_INOFENSIVAS = Object.freeze({
  "criar-pagamento": Object.freeze({
    status: [400],
    campo: "error",
    noCodigo: 'json({ error: "Corpo inválido." }, 400)',
  }),
  // sem o cabeçalho x-signature ela recusa antes de ler o corpo: 401 com o
  // JSON dela
  "webhook-mercadopago": Object.freeze({
    status: [401],
    campo: "error",
    noCodigo: 'json({ error: "Assinatura inválida." }, 401)',
  }),
  // sem o cabeçalho do segredo ela recusa antes de ler o corpo; sem o
  // RECONCILIACAO_SECRET no ambiente ela responde 503 com o JSON dela: subiu,
  // mas falta o segredo (SEGREDO_AUSENTE, que também para a loja)
  "reconciliar-pagamentos": Object.freeze({
    status: [401],
    campo: "error",
    noCodigo: 'json({ error: "Não autorizado." }, 401)',
    segredoAusente: Object.freeze({
      status: 503,
      campo: "error",
      valor: "Ambiente mal configurado.",
      noCodigo: 'json({ error: "Ambiente mal configurado." }, 503)',
    }),
  }),
  "estornar-pagamento": Object.freeze({
    status: [400],
    campo: "erro",
    noCodigo:
      "json({ erro: 'Corpo inválido: esperado JSON { refund_id }.' }, 400)",
  }),
  // confere o admin antes do corpo: 401 { erro }
  "credenciais-mercado-pago": Object.freeze({
    status: [401],
    campo: "erro",
    noCodigo:
      '{ erro: "Não autorizado: só o dono da loja mexe nas chaves de pagamento." }',
  }),
  "send-order-confirmation": Object.freeze({
    status: [400],
    campo: "motivo",
    valor: "pedido_invalido",
    noCodigo: "pedido_invalido: 400",
  }),
  "calculate-shipping": Object.freeze({
    status: [400],
    campo: "error",
    noCodigo: "respostaJson({ error: 'Corpo inválido.' }, 400)",
  }),
  "notify-new-order": Object.freeze({
    status: [400],
    campo: "erro",
    noCodigo:
      'json({ ok: false, erro: "orderId ausente ou fora do formato UUID" }, 400)',
  }),
  "send-otp-email": Object.freeze({
    status: [400],
    campo: "motivo",
    valor: "pedido_invalido",
    noCodigo: 'montarResposta({ ok: false, motivo: "pedido_invalido" })',
  }),
  "melhor-envio-etiqueta": Object.freeze({
    status: [400],
    campo: "error",
    noCodigo: "JSON.stringify({ error: 'Corpo inválido.' })",
  }),
  // confere o admin antes do corpo: a chave pública não é admin → 400 { error }
  "send-push": Object.freeze({
    status: [400],
    campo: "error",
    noCodigo: 'ErroPublicoDoEnvio("Unauthorized: Admin access required")',
  }),
  // confere o admin antes do corpo: 401 { erro }
  "credenciais-email": Object.freeze({
    status: [401],
    campo: "erro",
    noCodigo:
      '{ erro: "Não autorizado: só o dono da loja mexe no e-mail da loja." }',
  }),
  // O Send Email Hook responde 500 a TODO pedido recusado (protocolo do
  // Supabase), com o corpo PRÓPRIO { error: { http_code: 500, message } } e
  // sem `code` — o BOOT_ERROR do gateway é 503 COM `code`. O pedido
  // inofensivo (sem os cabeçalhos webhook-*) para na verificação da
  // assinatura, antes de banco, cofre e SMTP; sem o segredo no ambiente, para
  // antes até dela (index_recusa_antecipada_test.ts prova os dois). Os dois
  // 500 são iguais: quem separa é o LOG da function (`auth-send-email:
  // <codigo> <ms>ms`, index_codigo_da_falha_no_log_test.ts) — `segredo_ausente`
  // desde a publicação = SEGREDO_AUSENTE (R1 da revisão do 2e).
  "auth-send-email": Object.freeze({
    status: [500],
    campo: "error",
    formato: "ERRO_DO_HOOK",
    noCodigo: "{ error: { http_code: 500, message: MENSAGEM } }",
    segredoAusenteNoLog: Object.freeze({
      log: "segredo_ausente",
      noCodigo: 'new FalhaDoHook("segredo_ausente")',
    }),
  }),
});

/**
 * Publicáveis SEM chamada inofensiva, e por quê (hoje nenhuma). A frota não
 * as publica sozinha: sem prova de boot, quem publica é um humano, e a loja
 * termina em PAUSA_POS_CANARIO (functions.mjs) com elas listadas.
 */
export const FUNCTIONS_SEM_CHAMADA_INOFENSIVA = Object.freeze({});

/** Os desfechos que não dizem se a function subiu (a frota sai com 3). */
export const MOTIVOS_INCERTOS = Object.freeze([
  "CHAMADA_FALHOU",
  "RESPOSTA_ESTRANHA",
  "SEGREDOS_NAO_LIDOS",
]);

/** Prazo da chamada inofensiva no transporte real. */
export const PRAZO_DA_CHAMADA_MS = 20_000;

/**
 * Os segredos que a function EXIGE no ambiente da loja e cuja falta não
 * aparece na resposta da chamada inofensiva (achado 3 da revisão Opus,
 * 01/12/2026): a auth-send-email sem SEND_EMAIL_HOOK_SECRET responde o
 * MESMO 500 da recusa pela assinatura (index.ts: `if (!segredo) throw new
 * FalhaDoHook("segredo_ausente")`). A prova confere o NOME na lista de
 * segredos da loja (`supabase secrets list`), nunca o valor. Lista fixa,
 * lida do código: o teste trava a lista contra as env.get do index.ts (as
 * SUPABASE_* são da plataforma e sempre existem).
 */
export const SEGREDOS_EXIGIDOS = Object.freeze({
  "auth-send-email": Object.freeze(["SEND_EMAIL_HOOK_SECRET"]),
});

/** Prazo do `supabase secrets list` no transporte real. */
export const PRAZO_DA_LISTA_DE_SEGREDOS_MS = 60_000;
const RE_NOME_DE_SEGREDO = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Os NOMES de segredo da saída de `supabase secrets list -o json`: a lista
 * [{ name, value (o digest), updated_at? }] — ou { secrets: [...] }, com
 * aviso do CLI antes, se vier. Só o campo `name` é lido; o digest nunca sai
 * daqui, nem na mensagem de erro (saída fora do formato LANÇA sem citá-la).
 */
export function nomesDosSegredos(texto) {
  const t = String(texto ?? "");
  const ilegivel = () =>
    new Error(
      "supabase secrets list: saída fora do formato (esperada a lista JSON de { name, value })",
    );
  let v;
  try {
    v = JSON.parse(t.trim());
  } catch {
    const ini = t.indexOf("[");
    const fim = t.lastIndexOf("]");
    if (ini < 0 || fim <= ini) throw ilegivel();
    try {
      v = JSON.parse(t.slice(ini, fim + 1));
    } catch {
      throw ilegivel();
    }
  }
  const lista = Array.isArray(v) ? v : v?.secrets;
  if (!Array.isArray(lista)) throw ilegivel();
  const nomes = [];
  for (const s of lista) {
    const nome = s?.name;
    if (typeof nome !== "string" || !RE_NOME_DE_SEGREDO.test(nome))
      throw ilegivel();
    nomes.push(nome);
  }
  return nomes;
}

/** execFile como promessa, SEM shell: → { stdout }. */
function executarArquivoReal(comando, args, opcoes) {
  return new Promise((ok, falhou) => {
    execFile(comando, args, opcoes, (erro, stdout, stderr) => {
      if (erro) {
        if (falhaDeComandoEhTransitoria(erro, stderr)) {
          erro.transitorio = true;
          const retryAfterMs = extrairRetryAfterDeTexto(String(stderr || ""));
          if (retryAfterMs !== null)
            erro.retryAfterMs = Math.min(
              TETO_ESPERA_RETENTATIVA_MS,
              retryAfterMs,
            );
        }
        falhou(erro);
      } else ok({ stdout });
    });
  });
}

/**
 * O transporte real da lista de segredos de uma loja: `supabase secrets list
 * --project-ref <ref> -o json` por execFile (sem shell; `comando` = o
 * supabase do PATH), o ref conferido antes. → os NOMES (nomesDosSegredos).
 * Comando que falha ou saída ilegível LANÇA sem nada da saída na mensagem: o
 * digest de cada segredo nunca é gravado nem impresso.
 */
export function listarSegredosPeloSupabase({
  comando = "supabase",
  executarArquivo = executarArquivoReal,
  timeoutMs = PRAZO_DA_LISTA_DE_SEGREDOS_MS,
  agora = Date.now,
} = {}) {
  return async ({ ref }) => {
    if (!RE_REF.test(String(ref)))
      throw new Error("listarSegredos: ref fora do formato");
    let r;
    try {
      r = await executarArquivo(
        comando,
        ["secrets", "list", "--project-ref", ref, "-o", "json"],
        {
          shell: false,
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 4 * 1024 * 1024,
        },
      );
    } catch (e) {
      const codigo =
        typeof e?.code === "number" || /^[A-Z]+$/.test(String(e?.code))
          ? e.code
          : "?";
      const falha = new Error(
        `supabase secrets list falhou (código ${codigo}${e?.killed ? ", prazo" : ""})`,
      );
      if (e?.transitorio === true) {
        falha.transitorio = true;
        const retryAfterMs = lerRetryAfterMsDeErro(e, agora);
        if (retryAfterMs !== null)
          falha.retryAfterMs = Math.min(
            TETO_ESPERA_RETENTATIVA_MS,
            retryAfterMs,
          );
      }
      throw falha;
    }
    return nomesDosSegredos(r?.stdout);
  };
}

const RE_REF = /^[a-z]{20}$/;
const RE_FUNCAO = /^[a-z][a-z0-9-]+$/;
const RE_PUBLICAVEL = /^sb_publishable_[A-Za-z0-9_-]{8,}$/;
const RE_JWT = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/;

/**
 * A chave é PÚBLICA? A publicável (sb_publishable_…) ou o JWT antigo de
 * papel `anon`. Secreta (sb_secret_), token de acesso (sbp_), service_role
 * e o resto: não.
 */
export function chavePublicaValida(chave) {
  if (typeof chave !== "string") return false;
  if (RE_PUBLICAVEL.test(chave)) return true;
  const m = RE_JWT.exec(chave);
  if (!m) return false;
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    const carga = JSON.parse(
      atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)),
    );
    return carga?.role === "anon";
  } catch {
    return false;
  }
}

/**
 * O transporte real da chamada inofensiva: POST na URL da function da loja
 * (https://<ref>.supabase.co/functions/v1/<funcao>), corpo do pedido, prazo
 * `timeoutMs`. Com `verifyJwt` true, a chave de `chavePublicaDe(ref)` (a
 * pública que a vitrine serve) vai no `apikey` — e no Authorization só se for
 * o JWT anon (a publicável não é JWT: o supabase-js sem sessão também só
 * manda o apikey). Chave que não é pública LANÇA antes da rede, sem citar a
 * chave. → { status, headers, corpo }.
 */
export function chamarPelaRede({
  chavePublicaDe,
  fetchImpl = fetch,
  timeoutMs = PRAZO_DA_CHAMADA_MS,
}) {
  if (typeof chavePublicaDe !== "function")
    throw new Error("chamarPelaRede: sem chavePublicaDe");
  return async ({ ref, funcao, verifyJwt, metodo, corpo }) => {
    if (!RE_REF.test(String(ref)) || !RE_FUNCAO.test(String(funcao)))
      throw new Error("chamarPelaRede: ref ou function fora do formato");
    const headers = { "content-type": "application/json" };
    if (verifyJwt === true) {
      const chave = chavePublicaDe(ref);
      if (!chavePublicaValida(chave))
        throw new Error(
          `chamarPelaRede: a loja ${ref} não tem chave pública válida (só a publicável ou o JWT anon vão na chamada)`,
        );
      headers.apikey = chave;
      if (RE_JWT.test(chave)) headers.authorization = `Bearer ${chave}`;
    }
    const r = await fetchImpl(
      `https://${ref}.supabase.co/functions/v1/${funcao}`,
      {
        method: metodo,
        headers,
        body: corpo,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    return { status: r.status, headers: r.headers, corpo: await r.text() };
  };
}

/** Mensagens de log que querem dizer "a function não subiu". */
const RE_BOOT =
  /boot[_ ]?error|failed to boot|worker boot|failed to bootstrap|Cannot find module|Module not found|Uncaught (?:SyntaxError|ReferenceError|TypeError)/i;
const MAXIMO_DO_TRECHO = 300;
const MAXIMO_DE_LOGS_NA_EVIDENCIA = 5;

const trecho = (v) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .slice(0, MAXIMO_DO_TRECHO);

function cabecalho(headers, nome) {
  if (typeof headers?.get === "function") return headers.get(nome) ?? null;
  if (headers && typeof headers === "object") {
    const chave = Object.keys(headers).find((k) => k.toLowerCase() === nome);
    // eslint-disable-next-line security/detect-object-injection -- `chave` saiu das chaves do próprio objeto.
    return chave === undefined ? null : String(headers[chave]);
  }
  return null;
}

/** O corpo como objeto JSON; null se não for JSON de objeto ou vier como HTML. */
function corpoJson(r) {
  if (/html/i.test(String(cabecalho(r.headers, "content-type") ?? "")))
    return null;
  try {
    const v = JSON.parse(String(r.corpo ?? ""));
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** A resposta tem a cara do gateway do Supabase, não da function? */
const caraDoGateway = (j) =>
  j !== null &&
  (Object.hasOwn(j, "code") ||
    Object.hasOwn(j, "msg") ||
    /function was not found|authorization header|invalid jwt/i.test(
      String(j.message ?? ""),
    ));

/**
 * O JSON `j` (status `status`) é a resposta de validação que a tabela espera
 * de `esperado`? ERRO_DO_HOOK = o 500 próprio do Send Email Hook: `error` é
 * um objeto com http_code 500 e message de texto, e nada com cara de gateway.
 */
function respostaDaFunction(j, status, esperado) {
  if (j === null || !esperado.status.includes(status)) return false;
  if (!Object.hasOwn(j, esperado.campo)) return false;
  const v = j[esperado.campo];
  if (esperado.formato === "ERRO_DO_HOOK")
    return (
      !caraDoGateway(j) &&
      v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      v.http_code === 500 &&
      typeof v.message === "string" &&
      v.message !== ""
    );
  return esperado.valor === undefined || v === esperado.valor;
}

/** A resposta é a da function que subiu sem o segredo no ambiente? */
const semSegredo = (j, status, esperado) =>
  esperado.segredoAusente !== undefined &&
  j !== null &&
  !caraDoGateway(j) &&
  status === esperado.segredoAusente.status &&
  j[esperado.segredoAusente.campo] === esperado.segredoAusente.valor;

/** O instante de um log em ms (número, ou texto de data); null se não tem. */
function quandoDoLog(l) {
  const q = l?.quando;
  if (typeof q === "number" && Number.isFinite(q)) return q;
  if (typeof q === "string") {
    const t = Date.parse(q);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

/**
 * Prova que `funcao`, recém-publicada na loja `ref`, sobe. `desdeMs` = o
 * instante do disparo da publicação (log de antes não conta); `relogio` =
 * { agora(), dormir(ms) }.
 */
export async function provarBoot({
  ref,
  funcao,
  verifyJwt,
  desdeMs,
  chamar,
  lerLogs,
  listarSegredos,
  relogio,
  esperaDosLogsMs = ESPERA_DOS_LOGS_MS,
}) {
  if (typeof verifyJwt !== "boolean")
    throw new Error(
      `provarBoot: verifyJwt precisa ser true ou false (o do config.toml), veio ${String(verifyJwt)}`,
    );
  if (!Number.isFinite(desdeMs))
    throw new Error("provarBoot: desdeMs inválido");
  if (typeof chamar !== "function") throw new Error("provarBoot: sem chamar");
  if (lerLogs !== undefined && typeof lerLogs !== "function")
    throw new Error("provarBoot: lerLogs, se vier, tem de ser uma função");
  if (typeof relogio?.dormir !== "function")
    throw new Error("provarBoot: sem relógio");
  const base = { funcao, ref, verifyJwt };
  const falhou = (motivo, evidencia = {}) => ({
    ok: false,
    motivo,
    evidencia: { ...base, ...evidencia },
  });

  if (!Object.hasOwn(CHAMADAS_INOFENSIVAS, funcao))
    return falhou("SEM_CHAMADA_INOFENSIVA", {
      porque:
        new Map(Object.entries(FUNCTIONS_SEM_CHAMADA_INOFENSIVA)).get(funcao) ??
        "function fora da tabela de chamadas inofensivas",
    });
  // eslint-disable-next-line security/detect-object-injection -- `funcao` acabou de ser conferida contra as chaves da tabela congelada.
  const esperado = CHAMADAS_INOFENSIVAS[funcao];

  // 1. a chamada inofensiva: é ela que faz a function subir
  let r;
  try {
    r = await chamar({
      ref,
      funcao,
      verifyJwt,
      metodo: PEDIDO_INOFENSIVO.metodo,
      corpo: PEDIDO_INOFENSIVO.corpo,
    });
  } catch (e) {
    // o prazo estourou: a function não respondeu (FALHOU); o resto é rede
    if (e?.name === "TimeoutError")
      return falhou("TIMEOUT", { detalhe: trecho(e?.message ?? e) });
    return falhou("CHAMADA_FALHOU", { detalhe: trecho(e?.message ?? e) });
  }
  const status = r?.status;
  const j = r ? corpoJson(r) : null;
  const daResposta = {
    status: Number.isInteger(status) ? status : null,
    codigo: typeof j?.code === "string" ? j.code : null,
    corpo: trecho(r?.corpo),
  };
  if (!Number.isInteger(status)) return falhou("RESPOSTA_ESTRANHA", daResposta);
  if (semSegredo(j, status, esperado))
    return falhou("SEGREDO_AUSENTE", daResposta);
  // o 5xx só é prova quando é a resposta PRÓPRIA da function (o hook)
  const daFunction = respostaDaFunction(j, status, esperado);
  if (status >= 500 && !daFunction) return falhou("BOOT", daResposta);
  if (status === 404) return falhou("GATEWAY", daResposta);
  if (!daFunction)
    return falhou(
      status >= 400 && caraDoGateway(j) ? "GATEWAY" : "RESPOSTA_ESTRANHA",
      {
        ...daResposta,
        esperado: { status: esperado.status, campo: esperado.campo },
      },
    );

  // a function cuja falta de segredo a resposta não mostra (a auth-send-email:
  // o 500 é o mesmo): o NOME do segredo tem de estar na lista da loja
  const exigidos = new Map(Object.entries(SEGREDOS_EXIGIDOS)).get(funcao);
  if (exigidos) {
    const naoLidos = (detalhe) =>
      falhou("SEGREDOS_NAO_LIDOS", { ...daResposta, detalhe });
    if (typeof listarSegredos !== "function")
      return naoLidos(
        `sem a leitura dos nomes dos segredos da loja: ${exigidos.join(", ")} não se confere`,
      );
    let nomes;
    try {
      nomes = await listarSegredos({ ref });
    } catch (e) {
      return naoLidos(trecho(e?.message ?? e));
    }
    if (!Array.isArray(nomes) || nomes.some((n) => typeof n !== "string"))
      return naoLidos("a lista de segredos não veio como lista de nomes");
    const ausentes = exigidos.filter((n) => !nomes.includes(n));
    if (ausentes.length)
      return falhou("SEGREDO_AUSENTE", {
        ...daResposta,
        segredosAusentes: ausentes,
      });
  }

  // sem leitura de logs, a resposta da function é a prova
  if (lerLogs === undefined)
    return {
      ok: true,
      evidencia: { ...base, ...daResposta, logsLidos: null },
    };

  // 2. os logs desde o deploy, depois de a chamada subir a function
  await relogio.dormir(esperaDosLogsMs);
  let logs;
  try {
    logs = await lerLogs({ ref, funcao, desdeMs });
  } catch (e) {
    return falhou("LOGS_NAO_LIDOS", {
      ...daResposta,
      detalhe: trecho(e?.message ?? e),
    });
  }
  if (!Array.isArray(logs))
    return falhou("LOGS_NAO_LIDOS", {
      ...daResposta,
      detalhe: "a fonte de logs não devolveu uma lista",
    });
  const depois = logs.filter((l) => {
    const q = quandoDoLog(l);
    return q === null || q >= desdeMs;
  });
  const mensagem = (l) => (typeof l === "string" ? l : (l?.mensagem ?? ""));
  const deBoot = depois.map(mensagem).filter((m) => RE_BOOT.test(String(m)));
  if (deBoot.length)
    return falhou("BOOT", {
      ...daResposta,
      logs: deBoot.slice(0, MAXIMO_DE_LOGS_NA_EVIDENCIA).map(trecho),
    });
  // a function que só separa a falta do segredo pelo log (o 500 é o mesmo)
  const marca = esperado.segredoAusenteNoLog?.log;
  const semOSegredo = marca
    ? depois.map(mensagem).filter((m) =>
        String(m)
          .split(/[^A-Za-z0-9_]+/)
          .includes(marca),
      )
    : [];
  if (semOSegredo.length)
    return falhou("SEGREDO_AUSENTE", {
      ...daResposta,
      logs: semOSegredo.slice(0, MAXIMO_DE_LOGS_NA_EVIDENCIA).map(trecho),
    });
  return {
    ok: true,
    evidencia: { ...base, ...daResposta, logsLidos: depois.length },
  };
}
