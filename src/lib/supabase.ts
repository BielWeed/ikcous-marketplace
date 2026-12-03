// Importar `env` primeiro \u00E9 intencional: ele valida as vari\u00E1veis e, se faltarem,
// pinta a tela de erro antes de interromper o boot. Sem isso o app morria em sil\u00EAncio
// aqui mesmo, deixando o usu\u00E1rio preso no loader.
import { localStorageSeguro } from "@/lib/armazenamento-seguro";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/env";
import type { Database } from "@/types/database.types";
import { createClient } from "@supabase/supabase-js";

// Relógio do aparelho atrasado (caça 02/12/2026): o supabase-js só renova o
// login quando o `expires_at` do SERVIDOR chega perto do `Date.now()` do
// APARELHO. Com o aparelho D minutos atrasado ele acha que o token ainda vale
// por D minutos depois de vencido, e todo pedido sai com token vencido: o banco
// responde 401 "JWT expired" (e o gateway de Edge Functions responde 401
// "Invalid JWT") e a pessoa fica logada, com a tela quebrada. Aqui, quando (e
// só quando) a resposta indica token vencido, renova uma vez e repete o pedido,
// sem depender do relógio de ninguém.
const TOKEN_VENCIDO = /jwt expired/i;
// O gateway das Edge Functions (`verify_jwt = true`) devolve 401
// `{"code":401,"message":"Invalid JWT"}` (ou `{"msg":"Invalid JWT"}`) mesmo
// quando o JWT só venceu — diferente do PostgREST, ele não diz "JWT expired".
const INVALID_JWT_DO_GATEWAY = /^invalid jwt$/i;
// Renovação que não responde não pode prender o pedido: passado o prazo, ele
// segue com a resposta original (o 401), como se nada tivesse sido tentado.
const PRAZO_DA_RENOVACAO_MS = 15_000;

type LoginAtual = { token: string; userId: string };

// Várias telas pedindo ao mesmo tempo recebem o mesmo 401: uma só renovação.
let renovacaoEmVoo: Promise<LoginAtual | null> | null = null;

function respostaIndicaTokenVencido(url: string, corpo: string): boolean {
  if (TOKEN_VENCIDO.test(corpo)) return true;
  if (!url.includes("/functions/v1/")) return false;
  try {
    const dados = JSON.parse(corpo) as { message?: unknown; msg?: unknown };
    const texto =
      typeof dados?.message === "string"
        ? dados.message
        : typeof dados?.msg === "string"
          ? dados.msg
          : null;
    return texto !== null && INVALID_JWT_DO_GATEWAY.test(texto.trim());
  } catch {
    return false;
  }
}

// Relógio do aparelho adiantado (>= ~58,5 min, caça 02/12/2026, L6-20): o
// servidor de login devolve `expires_at` (hora do SERVIDOR) e `expires_in`
// (duração relativa em segundos, RFC 6749). O `@supabase/auth-js` dá
// precedência ao `expires_at` do servidor — se o aparelho está adiantado, o
// token recém-emitido já nasce "vencido" para `Date.now()`, disparando loop de
// refresh em toda consulta e a cada tick de 30 s, e derrubando a sessão local
// em erro não-retryable (ex.: 429) mesmo com o access token ainda válido no
// servidor. Recalcular `expires_at` a partir de `expires_in` e do relógio
// local capturado ANTES da requisição (conservador contra latência de rede)
// alinha a validade à régua que o SDK compara, sem depender de sincronia.
async function ajustarValidadeDaSessaoAoRelogioLocal(
  resposta: Response,
  inicioMs: number,
): Promise<Response> {
  if (
    !resposta.ok ||
    resposta.status === 204 ||
    resposta.status === 205 ||
    resposta.status === 304
  ) {
    return resposta;
  }
  const tipo = resposta.headers.get("content-type")?.toLowerCase() ?? "";
  if (tipo && !tipo.includes("json")) return resposta;
  const texto = await resposta
    .clone()
    .text()
    .catch(() => null);
  if (!texto) return resposta;
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    return resposta;
  }
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
    return resposta;
  }
  const sessao = dados as Record<string, unknown>;
  if (
    typeof sessao.access_token !== "string" ||
    !sessao.access_token ||
    typeof sessao.refresh_token !== "string" ||
    !sessao.refresh_token ||
    typeof sessao.expires_in !== "number" ||
    !Number.isFinite(sessao.expires_in) ||
    sessao.expires_in <= 0
  ) {
    return resposta;
  }
  const referenciaMs = Math.min(inicioMs, Date.now());
  const expiresAtLocal = Math.floor(referenciaMs / 1000 + sessao.expires_in);
  if (sessao.expires_at === expiresAtLocal) return resposta;
  const headers = new Headers(resposta.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  void resposta.body?.cancel().catch(() => undefined);
  return new Response(
    JSON.stringify({ ...sessao, expires_at: expiresAtLocal }),
    {
      status: resposta.status,
      statusText: resposta.statusText,
      headers,
    },
  );
}

/** O dono do token (`sub`), lido do próprio token SEM validar assinatura. */
function donoDoToken(token: string): string | null {
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  try {
    const base64 = partes[1].replace(/-/g, "+").replace(/_/g, "/");
    const texto = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const sub = (JSON.parse(texto) as { sub?: unknown }).sub;
    return typeof sub === "string" && sub !== "" ? sub : null;
  } catch {
    return null;
  }
}

async function renovarOLogin(vencido: string): Promise<LoginAtual | null> {
  try {
    // Outro pedido pode já ter renovado: então só repete, sem gastar outra
    // renovação (cada uma troca o token de renovação guardado).
    const { data: atual } = await supabase.auth.getSession();
    if (atual.session && atual.session.access_token !== vencido) {
      return {
        token: atual.session.access_token,
        userId: atual.session.user.id,
      };
    }
    const { data, error } = await supabase.auth.refreshSession();
    if (error || !data.session) return null;
    return { token: data.session.access_token, userId: data.session.user.id };
  } catch {
    return null;
  }
}

function loginNovoNoLugarDo(vencido: string): Promise<LoginAtual | null> {
  const emVoo = (renovacaoEmVoo ??= renovarOLogin(vencido));
  const liberar = () => {
    if (renovacaoEmVoo === emVoo) renovacaoEmVoo = null;
  };
  void emVoo.then(liberar, liberar);
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<null>((resolver) => {
    relogio = setTimeout(() => {
      liberar();
      resolver(null);
    }, PRAZO_DA_RENOVACAO_MS);
  });
  return Promise.race([emVoo, prazo]).finally(() => clearTimeout(relogio));
}

async function fetchQueRenovaTokenVencido(
  entrada: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const urlQualquer =
    typeof entrada === "string"
      ? entrada
      : entrada instanceof URL
        ? entrada.href
        : entrada instanceof Request
          ? entrada.url
          : null;
  const ehAuth = urlQualquer?.includes("/auth/v1/") ?? false;
  const inicioMs = ehAuth ? Date.now() : 0;
  // Procura o `fetch` global a cada chamada, como o supabase-js faz sem o seu.
  const resposta = await globalThis.fetch(entrada, init);
  // O próprio servidor de login (inclui a renovação) nunca entra na repetição
  // de 401; apenas calibra `expires_at` das sessões 2xx ao relógio local.
  if (ehAuth) {
    return ajustarValidadeDaSessaoAoRelogioLocal(resposta, inicioMs);
  }
  if (resposta.status !== 401) return resposta;

  // Só repete o que dá para repetir sem mudar nada: endereço em texto/URL (nunca
  // `Request`, cujo corpo já foi lido) e corpo que não é um fluxo de leitura única.
  const url =
    typeof entrada === "string"
      ? entrada
      : entrada instanceof URL
        ? entrada.href
        : null;
  if (url === null) return resposta;
  if (
    typeof ReadableStream !== "undefined" &&
    init?.body instanceof ReadableStream
  ) {
    return resposta;
  }
  const enviado = (new Headers(init?.headers).get("authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (!enviado) return resposta;
  // Quem é o dono do token que saiu: sem ler, não há como garantir que o pedido
  // repetido continua sendo da MESMA conta (a chave pública, por exemplo, não
  // tem dono e nunca vence).
  const dono = donoDoToken(enviado);
  if (dono === null) return resposta;

  const corpo = await resposta
    .clone()
    .text()
    .catch(() => "");
  if (!respostaIndicaTokenVencido(url, corpo)) return resposta;

  const novo = await loginNovoNoLugarDo(enviado);
  // Outra aba pode ter trocado de conta: o pedido da conta A (inclusive o que
  // fixou o cabeçalho de propósito) nunca é repetido com o token da conta B.
  if (!novo || novo.userId !== dono) return resposta;

  void resposta.body?.cancel().catch(() => undefined);
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${novo.token}`);
  // UMA repetição: se o token novo também for recusado, a resposta é essa.
  return globalThis.fetch(entrada, { ...init, headers });
}

// Chrome/Safari com "bloquear dados de sites" fazem o próprio ACESSO a
// `localStorage` lançar SecurityError (tela em branco antes do React se isso
// acontecesse na avaliação do módulo), e aparelho com a cota cheia faz o
// `setItem` lançar — o que derrubava o login ao guardar a sessão. O supabase-js
// usa o `storage` recebido DIRETO, sem alternativa; por isso recebe o
// armazenamento seguro: sem o de verdade, a sessão vive na memória (a cliente
// entra e compra; só não fica logada ao recarregar).
export const supabase = createClient<Database>(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: localStorageSeguro(),
    },
    global: { fetch: fetchQueRenovaTokenVencido },
    realtime: {
      params: {
        events_per_second: 10,
      },
      worker: true,
    },
  },
);

/**
 * A chave pública com que o cliente acima foi criado: é EXATAMENTE o que o
 * supabase-js manda em `Authorization: Bearer` quando não há sessão (o
 * `fetchWithAuth` cai nela). Quem precisa de uma chamada "sem sessão" mesmo com
 * alguém logado no aparelho (o pedido da visitante, caça 28/11/2026) fixa o
 * cabeçalho com ela — o servidor recebe o mesmo pedido de sempre.
 */
export const CHAVE_PUBLICA_DO_SUPABASE = SUPABASE_PUBLISHABLE_KEY;

// Diagnostic check for development only
if (import.meta.env.DEV) {
  supabase.auth.onAuthStateChange((event, session) => {
    console.log("[Supabase Auth] Event:", event, { hasSession: !!session });
  });
}
