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
// responde 401 "JWT expired" e a pessoa fica logada, com a tela quebrada.
// Aqui, quando (e só quando) a resposta diz que o token VENCEU, renova uma vez
// e repete o pedido, sem depender do relógio de ninguém.
const TOKEN_VENCIDO = /jwt expired/i;
// Várias telas pedindo ao mesmo tempo recebem o mesmo 401: uma só renovação.
let renovacaoEmVoo: Promise<string | null> | null = null;

function tokenNovoNoLugarDo(vencido: string): Promise<string | null> {
  renovacaoEmVoo ??= (async () => {
    try {
      // Outro pedido pode já ter renovado: então só repete, sem gastar outra
      // renovação (cada uma troca o token de renovação guardado).
      const { data: atual } = await supabase.auth.getSession();
      if (atual.session && atual.session.access_token !== vencido) {
        return atual.session.access_token;
      }
      const { data, error } = await supabase.auth.refreshSession();
      return error ? null : (data.session?.access_token ?? null);
    } catch {
      return null;
    } finally {
      renovacaoEmVoo = null;
    }
  })();
  return renovacaoEmVoo;
}

async function fetchQueRenovaTokenVencido(
  entrada: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  // Procura o `fetch` global a cada chamada, como o supabase-js faz sem o seu.
  const resposta = await globalThis.fetch(entrada, init);
  if (resposta.status !== 401) return resposta;

  // Só repete o que dá para repetir sem mudar nada: endereço em texto/URL (nunca
  // `Request`, cujo corpo já foi lido) e corpo que não é um fluxo de leitura única.
  const url =
    typeof entrada === "string"
      ? entrada
      : entrada instanceof URL
        ? entrada.href
        : null;
  // O próprio servidor de login (inclui a renovação) nunca passa por aqui.
  if (url === null || url.includes("/auth/v1/")) return resposta;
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

  const corpo = await resposta
    .clone()
    .text()
    .catch(() => "");
  if (!TOKEN_VENCIDO.test(corpo)) return resposta;

  const novo = await tokenNovoNoLugarDo(enviado);
  if (!novo) return resposta;

  void resposta.body?.cancel().catch(() => undefined);
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${novo}`);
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
