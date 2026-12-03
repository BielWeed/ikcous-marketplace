/**
 * THROTTLE COMPARTILHADO ENTRE ABAS DA CHECAGEM DE ATUALIZAÇÃO (escala 300).
 *
 * Sem coordenar o carimbo entre abas, 2+ abas abertas da mesma loja duplicam
 * requisições a `/version.json` no `setInterval` e na troca de abas
 * (`visibilitychange`). Não usamos `useLeaderElection` de propósito: a aba
 * líder não renuncia quando fica oculta (`hidden`), o que deixaria abas
 * visíveis sem checar atualização.
 *
 * Em vez disso, cada aba visível consulta o maior carimbo válido entre sua
 * memória local e `localStorage["pwa_last_update_check_at"]` (prefixo `pwa_`,
 * preservado na purga por `LOCALSTORAGE_PURGE_WHITELIST`):
 *   - `visibilitychange`: piso de 60 s (`PISO_CHECAGEM_VISIBILIDADE_MS`).
 *   - `setInterval`: piso de 19 min (`PISO_CHECAGEM_INTERVALO_MS` — 20 min com
 *     60 s de margem contra jitter negativo de timer de navegador e contra um
 *     `visibilitychange` logo após o boot, sem abrir mão da deduplicação entre
 *     abas escalonadas).
 *
 * Bordas tratadas:
 *   - `localStorage` bloqueado (`SecurityError` no getter, `getItem` ou
 *     `setItem`) ou cota cheia (`QuotaExceededError`): silenciados; a aba cai
 *     no fallback em memória sem jamais travar a checagem.
 *   - Valor corrompido (`""`, `"   "`, `"NaN"`, negativo, não-finito):
 *     ignorado.
 *   - Relógio do aparelho que recuou (`carimbo > agora`, idade negativa):
 *     cada fonte é validada separadamente; um carimbo futuro é ignorado e
 *     sobrescrito pelo carimbo atual para não prender a checagem por horas.
 */

export const CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO = "pwa_last_update_check_at";

/** Intervalo do polling periódico em aba visível (20 min). */
export const INTERVALO_CHECAGEM_ATUALIZACAO_MS = 20 * 60 * 1000;

/** Piso mínimo entre checagens ao voltar para a aba (60 s). */
export const PISO_CHECAGEM_VISIBILIDADE_MS = 60 * 1000;

/**
 * Piso mínimo do polling periódico (19 min = 20 min menos 60 s de margem).
 *
 * Usar o intervalo exato (20 min) como piso faz qualquer jitter negativo de
 * timer do navegador (ex.: Blink `DOMTimer` disparando 1–15 ms antes) ou um
 * `visibilitychange` logo após o boot descartar silenciosamente o tick e
 * atrasar a checagem para 40 minutos em uma aba única. A margem de 60 s evita
 * esse falso bloqueio mantendo a deduplicação entre abas escalonadas.
 */
export const PISO_CHECAGEM_INTERVALO_MS =
  INTERVALO_CHECAGEM_ATUALIZACAO_MS - PISO_CHECAGEM_VISIBILIDADE_MS;

export type ArmazenamentoDeChecagem = Pick<Storage, "getItem" | "setItem">;

function obterStoragePadrao(): ArmazenamentoDeChecagem | null {
  try {
    if (typeof globalThis === "undefined") return null;
    const storage = globalThis.localStorage;
    if (
      !storage ||
      typeof storage.getItem !== "function" ||
      typeof storage.setItem !== "function"
    ) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

function resolverStorage(
  storage: ArmazenamentoDeChecagem | null | undefined,
): ArmazenamentoDeChecagem | null {
  if (storage !== undefined) return storage;
  return obterStoragePadrao();
}

/** Lê o carimbo compartilhado de `pwa_last_update_check_at` (ms) ou `null`. */
export function lerUltimaChecagemCompartilhada(
  storage?: ArmazenamentoDeChecagem | null,
): number | null {
  const alvo = resolverStorage(storage);
  if (!alvo) return null;
  try {
    const bruto = alvo.getItem(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO);
    if (bruto === null) return null;
    const texto = bruto.trim();
    if (texto.length === 0) return null;
    const valor = Number(texto);
    if (!Number.isFinite(valor) || valor < 0) return null;
    return valor;
  } catch {
    return null;
  }
}

/** Grava o carimbo atual em `pwa_last_update_check_at` (melhor esforço). */
export function gravarUltimaChecagemCompartilhada(
  agora: number,
  storage?: ArmazenamentoDeChecagem | null,
): void {
  if (!Number.isFinite(agora) || agora < 0) return;
  const alvo = resolverStorage(storage);
  if (!alvo) return;
  try {
    alvo.setItem(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO, String(agora));
  } catch {
    // SecurityError / QuotaExceededError: segue no fallback em memória.
  }
}

export interface OpcoesReservaChecagem {
  readonly agora: number;
  readonly pisoMs: number;
  readonly ultimaEmMemoria: number;
  readonly storage?: ArmazenamentoDeChecagem | null;
}

/**
 * Decide se a aba pode disparar a checagem agora e, em caso positivo, grava o
 * carimbo atual em `localStorage` antes do `fetch` para deduplicar outras abas.
 *
 * O chamador deve atualizar sua própria variável em memória (`ultimaEmMemoria`)
 * quando esta função devolve `true`.
 */
export function reservarJanelaDeChecagem(
  opcoes: OpcoesReservaChecagem,
): boolean {
  const { agora, pisoMs, ultimaEmMemoria, storage } = opcoes;
  if (!Number.isFinite(agora)) return true;

  const salva = lerUltimaChecagemCompartilhada(storage);
  // Cada fonte é validada separadamente contra relógio no futuro: um carimbo
  // futuro no localStorage não invalida o piso válido da memória (nem o
  // contrário), e quando ambos estão no futuro a checagem roda e regrava o
  // carimbo atual.
  const memoriaValida =
    Number.isFinite(ultimaEmMemoria) && ultimaEmMemoria <= agora
      ? ultimaEmMemoria
      : Number.NEGATIVE_INFINITY;
  const compartilhadaValida =
    salva !== null && salva <= agora ? salva : Number.NEGATIVE_INFINITY;
  const ultimaValida = Math.max(memoriaValida, compartilhadaValida);

  const idade = agora - ultimaValida;
  if (idade >= 0 && idade < pisoMs) {
    return false;
  }

  gravarUltimaChecagemCompartilhada(agora, storage);
  return true;
}
