/* eslint-disable security/detect-object-injection -- as chaves são as etapas fechadas deste arquivo (PRAZOS_POR_ETAPA_MS), conferidas antes de usar; nenhuma vem de entrada remota. */
/**
 * esperar.mjs — espera UM run do GitHub Actions terminar, sem nunca chutar o
 * resultado (29/11/2026, tarefa 8 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O orquestrador da frota dispara um run (conferir, aplicar, publicar
 * functions) e precisa saber como ele acabou antes de dar o próximo passo
 * naquela loja. Este módulo só LÊ: consulta o run pelo id a cada 20 s.
 *
 * O QUE ELE DEVOLVE ({ estado, motivo?, conclusao?, http?, run, consultas,
 * esperouMs }):
 *   SUCESSO  o run terminou com conclusion=success;
 *   FALHOU   o run terminou com outra conclusão conhecida (failure,
 *            cancelled, timed_out…): o orquestrador PARA, nunca repete;
 *   INCERTO  não dá para saber, e o orquestrador também PARA:
 *            PRAZO      o prazo da etapa acabou com o run ainda rodando (ele
 *                       pode terminar depois; um apply pode ter gravado);
 *            DISJUNTOR  a API do GitHub falhou (5xx ou rede) 3 vezes seguidas;
 *            API_RECUSOU 401/403/404/422: insistir não muda a resposta;
 *            OUTRO_RUN  a API devolveu um run com outro id;
 *            CONCLUSAO_DESCONHECIDA terminou com conclusão vazia ou estranha.
 * `run` é o último estado VISTO (null se nenhuma leitura deu certo).
 *
 * O DISJUNTOR pode ser compartilhado entre várias esperas (a janela de lojas
 * do orquestrador): falhas de esperas diferentes somam, qualquer leitura boa
 * zera a conta, e depois de aberto nenhuma espera consulta a API de novo —
 * quem fecha é um humano, rodando o orquestrador outra vez.
 *
 * Nada aqui dispara, cancela ou repete run: lerRunPeloGh só roda
 * `gh run view <id> --json …`.
 */

import { execFile } from "node:child_process";

export const INTERVALO_MS = 20_000;
/**
 * Prazo de cada etapa, do início da espera. Medido na 1.5.254 (29/11/2026):
 * conferir ~15–25 s, aplicar ~40 s, publicar uma function ~40–80 s. O prazo é
 * o tempo-limite do job (conferir 10 min, publicar 15 min; o aplicar não tem)
 * mais a fila do grupo de concorrência do banco da loja.
 */
export const PRAZOS_POR_ETAPA_MS = Object.freeze({
  conferir: 15 * 60_000,
  aplicar: 30 * 60_000,
  functions: 25 * 60_000,
});
export const ERROS_SEGUIDOS_PARA_ABRIR = 3;
/** Conclusões do GitHub que querem dizer "terminou e não deu certo". */
const CONCLUSOES_DE_FALHA = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "startup_failure",
  "action_required",
  "neutral",
  "skipped",
  "stale",
]);
const CAMPOS_DO_RUN =
  "databaseId,status,conclusion,createdAt,updatedAt,headSha,displayTitle,url";

/**
 * O disjuntor: `falhou()` a cada erro passageiro (5xx, rede), `deuCerto()` a
 * cada leitura boa (zera a conta enquanto fechado), `aberto()`.
 */
export function criarDisjuntor({ limite = ERROS_SEGUIDOS_PARA_ABRIR } = {}) {
  let seguidos = 0;
  let aberto = false;
  return {
    falhou() {
      seguidos += 1;
      if (seguidos >= limite) aberto = true;
    },
    // zera a conta; o aberto não fecha por aqui
    deuCerto() {
      seguidos = 0;
    },
    aberto: () => aberto,
  };
}

/** O código HTTP de um erro (campo `status` ou "HTTP nnn" na mensagem); null = rede. */
export function codigoHttpDoErro(e) {
  if (Number.isInteger(e?.status)) return e.status;
  const m = /\bHTTP (\d{3})\b/.exec(String(e?.message ?? ""));
  return m ? Number(m[1]) : null;
}

/**
 * Espera o run `id` (inteiro positivo) da `etapa` terminar. `lerRun(id)` →
 * o run (objeto do `gh run view --json`) ou lança com `status` HTTP;
 * `relogio` = { agora() ms, dormir(ms) }; `disjuntor` opcional (compartilhe
 * entre esperas); `prazoMs` opcional (padrão: o da etapa).
 */
export async function esperarRun({
  id,
  etapa,
  lerRun,
  relogio,
  disjuntor = criarDisjuntor(),
  prazoMs,
}) {
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new Error(`id de run inválido: ${String(id)}`);
  if (!Object.hasOwn(PRAZOS_POR_ETAPA_MS, String(etapa)))
    throw new Error(
      `etapa desconhecida: ${String(etapa)} (${Object.keys(PRAZOS_POR_ETAPA_MS).join(", ")})`,
    );
  const prazo = prazoMs ?? PRAZOS_POR_ETAPA_MS[etapa];
  if (!Number.isFinite(prazo) || prazo <= 0)
    throw new Error(`prazo inválido: ${String(prazoMs)}`);
  const inicio = relogio.agora();
  const fim = inicio + prazo;
  let ultimo = null;
  let consultas = 0;
  const sair = (resto) => ({
    ...resto,
    run: ultimo,
    consultas,
    esperouMs: relogio.agora() - inicio,
  });
  const incerto = (motivo, extra = {}) =>
    sair({ estado: "INCERTO", motivo, ...extra });

  for (;;) {
    if (disjuntor.aberto()) return incerto("DISJUNTOR");
    consultas += 1;
    let lido;
    try {
      lido = await lerRun(id);
    } catch (e) {
      const http = codigoHttpDoErro(e);
      if (http === null || http >= 500) {
        disjuntor.falhou();
        if (disjuntor.aberto()) return incerto("DISJUNTOR");
      } else if (http !== 429) {
        return incerto("API_RECUSOU", { http });
      }
      lido = undefined;
    }
    if (lido !== undefined) {
      disjuntor.deuCerto();
      if (lido?.databaseId !== id) return incerto("OUTRO_RUN");
      ultimo = lido;
      if (lido.status === "completed") {
        const c = lido.conclusion;
        if (c === "success") return sair({ estado: "SUCESSO", conclusao: c });
        if (CONCLUSOES_DE_FALHA.has(c))
          return sair({ estado: "FALHOU", conclusao: c });
        return incerto("CONCLUSAO_DESCONHECIDA", { conclusao: c ?? null });
      }
    }
    const agora = relogio.agora();
    if (agora >= fim) return incerto("PRAZO");
    await relogio.dormir(Math.min(INTERVALO_MS, fim - agora));
  }
}

function ghReal(args) {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      { maxBuffer: 8 * 1024 * 1024, timeout: 60_000, windowsHide: true },
      (erro, stdout, stderr) => {
        if (erro)
          reject(
            new Error(
              String(stderr || erro.message)
                .trim()
                .slice(0, 300),
            ),
          );
        else resolve(stdout);
      },
    );
  });
}

/**
 * lerRun pelo gh: `gh run view <id> --json …` e nada mais. Erro do gh vira
 * Error com `status` (o código HTTP da mensagem, ou null = rede).
 */
export function lerRunPeloGh(executarGh = ghReal) {
  return async (id) => {
    let saida;
    try {
      saida = await executarGh([
        "run",
        "view",
        String(id),
        "--json",
        CAMPOS_DO_RUN,
      ]);
    } catch (e) {
      const erro = new Error(
        `gh run view ${id}: ${String(e?.message ?? e).slice(0, 300)}`,
      );
      erro.status = codigoHttpDoErro(e);
      throw erro;
    }
    return JSON.parse(saida);
  };
}

/** O relógio de verdade (o orquestrador usa este; os testes, um falso). */
export const RELOGIO_REAL = Object.freeze({
  agora: () => Date.now(),
  dormir: (ms) => new Promise((ok) => setTimeout(ok, ms)),
});
