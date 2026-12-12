/**
 * Fatiamento e envio sequencial de lotes para a Edge Function `send-push`.
 *
 * A `send-push` impõe teto rígido de 256 KB no corpo JSON (`LIMITE_CORPO_BYTES`
 * em `supabase/functions/send-push/index.ts`, HTTP 413). Cada chamada aqui fica
 * abaixo de `<= 200` tokens E `<= 180 KB` de JSON serializado medidos em bytes
 * UTF-8 reais (`TextEncoder`), com folga segura abaixo dos 256 KB.
 */

export const LIMITE_TOKENS_POR_LOTE_PUSH = 200;
export const LIMITE_BYTES_POR_LOTE_PUSH = 180 * 1024;

export type MensagemPush = { title: string; body: string; url: string };

export type TokenPush = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type FalhaAgrupadaPush = {
  status?: number | null;
  motivo?: string;
  quantidade?: number;
  exemplo?: string;
};

export type RespostaLotePush = {
  ok?: boolean;
  total?: number;
  enviados?: number;
  falharam?: number;
  removidas?: number;
  naoTentados?: number;
  falhas?: FalhaAgrupadaPush[];
  parcial?: boolean;
  tempoEsgotado?: boolean;
};

export type ResultadoEnvioEmLotes = {
  envioConfirmado: boolean;
  ultimoErro: unknown;
  interrompido: boolean;
  lotesDisparados: number;
  lotesConfirmados: number;
  entregues: number;
  falharam: number;
  mortos: number;
  naoTentados: number;
  tokensRestantes: TokenPush[];
  falhas: FalhaAgrupadaPush[] | null;
  incertos: number;
  tokensIncertos: TokenPush[];
  parouPor: "nenhum" | "tempo_esgotado" | "erro_de_lote" | "interrompido";
};

const encoderUtf8 = new TextEncoder();

export function bytesJsonUtf8(valor: unknown): number {
  return encoderUtf8.encode(JSON.stringify(valor)).byteLength;
}

/**
 * Fatia `tokens` em lotes sequenciais preservando a ordem exata e respeitando
 * `<= maxTokens` e `<= maxBytes` em UTF-8 real do payload JSON serializado
 * `{ ...mensagem, tokens: lote }`.
 *
 * Se um único token sozinho já ultrapassar `maxBytes`, ele segue isolado em um
 * lote de 1 elemento (nunca entra em loop nem descarta silenciosamente).
 */
export function fatiarLotesDePush(
  mensagem: MensagemPush,
  tokens: readonly TokenPush[],
  opcoes?: {
    maxTokens?: number;
    maxBytes?: number;
  },
): TokenPush[][] {
  if (tokens.length === 0) return [];
  const maxTokens = Math.max(
    1,
    Math.floor(opcoes?.maxTokens ?? LIMITE_TOKENS_POR_LOTE_PUSH),
  );
  const maxBytes = Math.max(
    1,
    Math.floor(opcoes?.maxBytes ?? LIMITE_BYTES_POR_LOTE_PUSH),
  );

  // `JSON.stringify({ ...mensagem, tokens: [t0, t1] })` soma exatamente
  // `bytes(JSON.stringify(t0))` ao envelope vazio e `1 + bytes(JSON.stringify(t1))`
  // por cada token seguinte (vírgula ASCII = 1 byte em UTF-8). Medição exata O(N).
  const bytesBase = bytesJsonUtf8({ ...mensagem, tokens: [] });
  const lotes: TokenPush[][] = [];
  let loteAtual: TokenPush[] = [];
  let bytesAtual = bytesBase;

  for (const token of tokens) {
    const bytesToken = bytesJsonUtf8(token);
    const separador = loteAtual.length > 0 ? 1 : 0;
    const proximoTamanho = bytesAtual + separador + bytesToken;

    if (
      loteAtual.length > 0 &&
      (loteAtual.length >= maxTokens || proximoTamanho > maxBytes)
    ) {
      lotes.push(loteAtual);
      loteAtual = [token];
      bytesAtual = bytesBase + bytesToken;
    } else {
      loteAtual.push(token);
      bytesAtual = proximoTamanho;
    }
  }

  if (loteAtual.length > 0) {
    lotes.push(loteAtual);
  }
  return lotes;
}

function mesclarFalhasPush(
  listas: readonly (readonly FalhaAgrupadaPush[])[],
): FalhaAgrupadaPush[] {
  if (listas.length === 1) {
    return [...listas[0]];
  }
  const grupos = new Map<string, FalhaAgrupadaPush>();
  for (const lista of listas) {
    for (const falha of lista) {
      const chave = `${falha.status ?? "-"}|${falha.motivo ?? ""}`;
      const existente = grupos.get(chave);
      const qtd =
        typeof falha.quantidade === "number" &&
        Number.isInteger(falha.quantidade) &&
        falha.quantidade > 0
          ? falha.quantidade
          : 0;
      if (existente) {
        existente.quantidade = (existente.quantidade ?? 0) + qtd;
      } else {
        grupos.set(chave, {
          ...falha,
          ...(qtd > 0 ? { quantidade: qtd } : {}),
        });
      }
    }
  }
  return [...grupos.values()].sort(
    (a, b) =>
      (b.quantidade ?? 0) - (a.quantidade ?? 0) ||
      String(a.motivo ?? "").localeCompare(String(b.motivo ?? "")),
  );
}

/**
 * Dispara `tokens` em lotes sequenciais, agregando `entregues`, `falharam`,
 * `mortos` (`removidas`) e `falhas`. Interrompe imediatamente se um lote
 * falhar, se a Edge Function esgotar seu orçamento de tempo (`naoTentados > 0`)
 * ou se `deveParar()` ficar verdadeiro (desmontagem ou troca de conta).
 *
 * Em erro de lote, o lote que falhou pode já ter sido entregue no servidor e
 * segue em `tokensIncertos` (`incertos`); `tokensRestantes` (`naoTentados`)
 * guarda apenas os lotes seguintes que nunca foram tentados.
 */
export async function enviarTokensEmLotes({
  mensagem,
  tokens,
  enviarLote,
  deveParar,
  exigirSomaExata = false,
  maxTokens = LIMITE_TOKENS_POR_LOTE_PUSH,
  maxBytes = LIMITE_BYTES_POR_LOTE_PUSH,
}: {
  mensagem: MensagemPush;
  tokens: readonly TokenPush[];
  enviarLote: (
    mensagem: MensagemPush,
    lote: TokenPush[],
  ) => Promise<{ data: RespostaLotePush | null; error: unknown }>;
  deveParar?: () => boolean;
  exigirSomaExata?: boolean;
  maxTokens?: number;
  maxBytes?: number;
}): Promise<ResultadoEnvioEmLotes> {
  const lotes = fatiarLotesDePush(mensagem, tokens, { maxTokens, maxBytes });
  let entregues = 0;
  let falharam = 0;
  let mortos = 0;
  let naoTentados = 0;
  let incertos = 0;
  let lotesDisparados = 0;
  let lotesConfirmados = 0;
  let ultimoErro: unknown = null;
  let interrompido = false;
  let parouPor: ResultadoEnvioEmLotes["parouPor"] = "nenhum";
  let tokensRestantes: TokenPush[] = [];
  const listasDeFalhas: FalhaAgrupadaPush[][] = [];
  let tokensIncertos: TokenPush[] = [];

  for (const [i, lote] of lotes.entries()) {
    if (deveParar?.()) {
      interrompido = true;
      parouPor = "interrompido";
      const pendentes = lotes.slice(i).flat();
      naoTentados += pendentes.length;
      if (lotesConfirmados > 0) {
        tokensRestantes = pendentes;
      }
      break;
    }

    lotesDisparados += 1;
    const { data: envio, error } = await enviarLote(mensagem, lote);

    const enviadosDoLote = envio?.enviados;
    const falharamDoLote = envio?.falharam;
    const naoTentadosRaw = envio?.naoTentados;
    const removidasRaw = envio?.removidas;

    const enviadosValido =
      typeof enviadosDoLote === "number" &&
      Number.isInteger(enviadosDoLote) &&
      enviadosDoLote >= 0;
    const falharamValido =
      typeof falharamDoLote === "number" &&
      Number.isInteger(falharamDoLote) &&
      falharamDoLote >= 0;
    const naoTentadosValido =
      naoTentadosRaw === undefined
        ? 0
        : typeof naoTentadosRaw === "number" &&
            Number.isInteger(naoTentadosRaw) &&
            naoTentadosRaw >= 0
          ? naoTentadosRaw
          : -1;

    const somaExata =
      enviadosValido &&
      falharamValido &&
      naoTentadosValido >= 0 &&
      enviadosDoLote + falharamDoLote + naoTentadosValido === lote.length;

    const loteConfirmado = exigirSomaExata
      ? !error && somaExata
      : !error && enviadosValido;

    if (!loteConfirmado || typeof enviadosDoLote !== "number") {
      ultimoErro = error;
      if (deveParar?.()) {
        interrompido = true;
        parouPor = "interrompido";
      } else {
        parouPor = "erro_de_lote";
      }
      tokensIncertos = [...lote];
      incertos = lote.length;
      if (lotesConfirmados > 0) {
        const nuncaTentados = lotes.slice(i + 1).flat();
        naoTentados += nuncaTentados.length;
        tokensRestantes = nuncaTentados;
      }
      break;
    }

    lotesConfirmados += 1;
    entregues += enviadosDoLote;
    falharam += Number(falharamDoLote ?? 0);
    if (
      typeof removidasRaw === "number" &&
      Number.isInteger(removidasRaw) &&
      removidasRaw >= 0
    ) {
      mortos += removidasRaw;
    }
    if (Array.isArray(envio?.falhas)) {
      listasDeFalhas.push(envio.falhas);
    }

    const naoTentadosDoLote = naoTentadosValido > 0 ? naoTentadosValido : 0;
    if (naoTentadosDoLote > 0) {
      parouPor = "tempo_esgotado";
      const restantesAposLote = lotes.slice(i + 1).flat();
      naoTentados += naoTentadosDoLote + restantesAposLote.length;
      if (somaExata) {
        tokensRestantes = [
          ...lote.slice(-naoTentadosDoLote),
          ...restantesAposLote,
        ];
      }
      if (deveParar?.()) {
        interrompido = true;
      }
      break;
    }

    if (deveParar?.()) {
      interrompido = true;
      if (i + 1 < lotes.length) {
        parouPor = "interrompido";
        const restantesAposLote = lotes.slice(i + 1).flat();
        naoTentados += restantesAposLote.length;
        tokensRestantes = restantesAposLote;
      }
      break;
    }
  }

  const envioConfirmado =
    lotesConfirmados > 0 && (parouPor !== "erro_de_lote" || entregues > 0);

  return {
    envioConfirmado,
    ultimoErro,
    interrompido,
    lotesDisparados,
    lotesConfirmados,
    entregues,
    falharam,
    mortos,
    naoTentados,
    tokensRestantes,
    incertos,
    tokensIncertos,
    falhas:
      listasDeFalhas.length > 0 ? mesclarFalhasPush(listasDeFalhas) : null,
    parouPor,
  };
}
