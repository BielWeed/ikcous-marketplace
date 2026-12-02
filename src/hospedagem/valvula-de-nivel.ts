// LOTE Q, Q8a — peças PURAS da válvula de nível. O porteiro as chama desde o
// Q8b (`porteiro.ts`, desligadas por padrão: sem o ref da loja em
// `IKCOUS_VALVULA_DE_NIVEL` nada daqui roda). Provas: as peças em
// `tests/front/valvula-de-nivel-pecas-puras.test.ts`, o fluxo em
// `tests/front/valvula-de-nivel-no-fluxo.test.ts`.
//
// A ideia: se o banco de uma loja está ATRÁS do nível que o código no ar exige
// (`nivel_do_banco()` < `src/hospedagem/nivel-exigido.json`), o porteiro
// responde 503 "em atualização" em vez de deixar código novo falar com banco
// velho. Duas regras mandam em tudo:
//   1. DESLIGADA POR PADRÃO (`valvulaLigadaPara`): sem interruptor, ou com
//      lixo nele, não vale para loja nenhuma.
//   2. DÚVIDA = COMPORTAMENTO DE HOJE (`decidirValvula`): nível ilegível nunca
//      fecha uma loja que talvez esteja saudável.
//
// Number, não BigInt: o nível é a versão de migration (14 dígitos,
// `AAAAMMDDHHMMSS`), muito abaixo de 2^53, e chega por JSON (`JSON.parse` só
// produz Number: um BigInt nunca vem da leitura, e BigInt exigiria alvo ES2020
// e custaria bytes na borda). A comparação é exata porque só se compara quando
// os dois são `Number.isSafeInteger` E têm 14 dígitos; qualquer outra coisa
// (inclusive número além de 2^53, que o parse já teria arredondado) é dúvida.
//
// Estado assumido: puras e idempotentes — sem rede, sem env (o interruptor
// chega por argumento), sem relógio, sem cache. Só import relativo (a borda da
// Vercel não resolve `@/`) e só `escapeHtml`, que o porteiro já carrega.
import { escapeHtml } from "../config/identidadeNoHtml";

// ─── interruptor ────────────────────────────────────────────────────────────

const RE_REF = /^[a-z]{20}$/; // o mesmo formato que a frota valida

/**
 * A válvula vale para ESTA loja? `interruptor` é o texto cru da variável
 * `IKCOUS_VALVULA_DE_NIVEL`: refs separados por vírgula e/ou espaço.
 * Ausente, vazio, não-texto ou sem o ref = `false`. Só ref bem formado (20
 * letras minúsculas, sem normalizar nada) liga; token malformado é ignorado.
 * Sem valor "todas" de propósito: ligar para todas é decisão do Q15.
 */
export function valvulaLigadaPara(ref: unknown, interruptor: unknown): boolean {
  if (typeof ref !== "string" || !RE_REF.test(ref)) return false;
  if (typeof interruptor !== "string") return false;
  // `ref` já é bem formado: só um token IGUAL a ele conta.
  return interruptor.split(/[\s,]+/).includes(ref);
}

// ─── decisão ────────────────────────────────────────────────────────────────

export type MotivoDaValvula =
  | "banco-abaixo-do-exigido"
  | "banco-em-dia"
  | "nivel-do-banco-ilegivel"
  | "nivel-exigido-ilegivel";

export interface EntradaDaValvula {
  readonly nivelDoBanco: unknown;
  readonly nivelExigido: unknown;
}

/** Versão de migration: 14 dígitos, inteiro seguro. Resto = ilegível. */
function nivelLegivel(n: unknown): n is number {
  return (
    typeof n === "number" &&
    Number.isSafeInteger(n) &&
    n >= 10_000_000_000_000 &&
    n <= 99_999_999_999_999
  );
}

/** `emAtualizacao: true` SÓ com os dois níveis legíveis e banco < exigido.
 * Igual ou acima, ou qualquer dúvida, é `false` (o comportamento de hoje). */
export function decidirValvula(entrada: EntradaDaValvula | null | undefined): {
  emAtualizacao: boolean;
  motivo: MotivoDaValvula;
} {
  const banco = entrada?.nivelDoBanco;
  const exigido = entrada?.nivelExigido;
  if (!nivelLegivel(banco))
    return { emAtualizacao: false, motivo: "nivel-do-banco-ilegivel" };
  if (!nivelLegivel(exigido))
    return { emAtualizacao: false, motivo: "nivel-exigido-ilegivel" };
  return banco < exigido
    ? { emAtualizacao: true, motivo: "banco-abaixo-do-exigido" }
    : { emAtualizacao: false, motivo: "banco-em-dia" };
}

// ─── resposta ───────────────────────────────────────────────────────────────

/** Telefone com máscara, nada além de dígitos e `+ ( ) . -` e espaço. */
const RE_FONE = /^[+\d\s().-]{8,40}$/;

/** `https://wa.me/<dígitos>` ou `null`. Dígitos misturados com lixo não viram
 * número "montado": link errado é pior que nenhum link. */
function linkDoWhatsapp(contato: string): string | null {
  if (!RE_FONE.test(contato)) return null;
  let d = contato.replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  else if (!((d.length === 12 || d.length === 13) && d.startsWith("55")))
    return null;
  return `https://wa.me/${d}`;
}

/**
 * 503 "loja em atualização" (o banco da loja ainda está sendo atualizado).
 * `contato` é o WhatsApp que `v_store_config` expõe (texto cru da lojista):
 * vira link se for telefone, e aparece SEMPRE escapado e cortado em 40
 * caracteres. Sem contato utilizável a frase sai sem link. Mesmo molde da
 * página de manutenção: sem script (a CSP de produção só libera 1 hash),
 * recarga por `<meta http-equiv="refresh">`, `no-store` (a loja que volta não
 * pode ficar presa num cache) e `retry-after` curto: dura minutos, não horas.
 * `x-ikcous-porteiro: em-atualizacao` é só diagnóstico; o service worker o
 * trata como motivo desconhecido (preserva a página guardada).
 */
export function respostaEmAtualizacao(contato?: unknown): Response {
  const texto = typeof contato === "string" ? contato.trim().slice(0, 40) : "";
  const link = texto === "" ? null : linkDoWhatsapp(texto);
  const ajuda =
    texto === ""
      ? "Tente de novo em alguns minutos."
      : `Precisa de ajuda? Fale com a loja: ${
          link === null
            ? escapeHtml(texto)
            : `<a href="${escapeHtml(link)}" rel="noopener noreferrer">${escapeHtml(texto)}</a>`
        }`;
  const frase = "Loja em atualização, volta em instantes.";
  const corpo = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="refresh" content="30"><title>${escapeHtml(frase)}</title><style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;box-sizing:border-box;text-align:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:#fafafa;color:#18181b}p{margin:0;max-width:320px;font-size:16px;line-height:1.5}small{max-width:320px;font-size:13px;line-height:1.5;color:#52525b}a{color:#18181b;font-weight:700}a.botao{padding:14px 28px;border-radius:14px;background:#18181b;color:#fafafa;font-size:15px;text-decoration:none}</style></head><body><p>${escapeHtml(frase)}</p><a class="botao" href="">${escapeHtml("Tentar de novo")}</a><small>${ajuda}</small></body></html>`;
  return new Response(corpo, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "30",
      "x-ikcous-porteiro": "em-atualizacao",
    },
  });
}
