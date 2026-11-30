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
 *      antes da chamada não há boot nenhum para dar erro.
 *
 * O QUE DEVOLVE: { ok: true, evidencia } ou { ok: false, motivo, evidencia }:
 *   BOOT                    5xx na chamada (BOOT_ERROR do gateway ou erro da
 *                           própria function) que não é a resposta de
 *                           validação DELA (só a auth-send-email valida com
 *                           500, de corpo próprio), ou "boot error" nos logs;
 *   SEGREDO_AUSENTE         a function subiu, mas respondeu que falta o
 *                           segredo no ambiente (reconciliar-pagamentos, 503
 *                           com o JSON dela; auth-send-email, o log
 *                           `segredo_ausente` desde a publicação): também
 *                           para a loja;
 *   GATEWAY                 404 do gateway, ou resposta com a cara do
 *                           gateway (o 401 do verify_jwt sem chave);
 *   RESPOSTA_ESTRANHA       HTML, texto, JSON quebrado, 2xx (passou da
 *                           validação!) ou um 4xx que não é o da function;
 *   CHAMADA_FALHOU          a chamada não voltou (rede);
 *   LOGS_NAO_LIDOS          os logs não se leram: sem eles, não há prova;
 *   SEM_CHAMADA_INOFENSIVA  a function não tem chamada inofensiva conhecida
 *                           (FUNCTIONS_SEM_CHAMADA_INOFENSIVA): nada é chamado.
 *
 * `chamar` e `lerLogs` são injetados (o transporte real fica com quem monta a
 * frota): `chamar({ ref, funcao, verifyJwt, metodo, corpo })` →
 * { status, headers (Map ou objeto), corpo (texto) } ou LANÇA sem resposta. O
 * transporte põe a chave PÚBLICA do projeto só quando `verifyJwt` é true (sem
 * ela o gateway responde 401 antes da function subir) e nunca a grava.
 * `lerLogs({ ref, funcao, desdeMs })` → lista de { quando?, mensagem } ou de
 * textos.
 */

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
 * (credenciais-email, send-push) recusam por isso, e a recusa é delas.
 */
export const CHAMADAS_INOFENSIVAS = Object.freeze({
  "criar-pagamento": Object.freeze({
    status: [400],
    campo: "error",
    noCodigo: 'json({ error: "Corpo inválido." }, 400)',
  }),
  "webhook-mercadopago": Object.freeze({
    status: [400],
    campo: "error",
    noCodigo: 'json({ error: "Corpo inválido." }, 400)',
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
  "credenciais-mercado-pago": Object.freeze({
    status: [400],
    campo: "erro",
    noCodigo: 'json({ erro: "Corpo inválido: esperado JSON." }, 400)',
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
  relogio,
  esperaDosLogsMs = ESPERA_DOS_LOGS_MS,
}) {
  if (typeof verifyJwt !== "boolean")
    throw new Error(
      `provarBoot: verifyJwt precisa ser true ou false (o do config.toml), veio ${String(verifyJwt)}`,
    );
  if (!Number.isFinite(desdeMs))
    throw new Error("provarBoot: desdeMs inválido");
  if (typeof chamar !== "function" || typeof lerLogs !== "function")
    throw new Error("provarBoot: sem chamar/lerLogs");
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
