/**
 * Leitura segura de JSON com teto estrito de bytes por streaming.
 *
 * Nunca chama `req.text()` nem `req.arrayBuffer()` antes de limitar o tamanho:
 * um corpo malicioso sem `Content-Length` (Transfer-Encoding: chunked) ou com
 * `Content-Length` mentiroso é interrompido e cancelado assim que a soma de
 * bytes lidos ultrapassa `limiteBytes`, protegendo a RAM e a CPU do isolado.
 */
export type ResultadoLeituraJsonLimitado =
  | { ok: true; dados: unknown }
  | { ok: false; erro: "payload_grande" | "json_invalido" };

export async function lerJsonLimitado(
  req: Request,
  limiteBytes: number,
): Promise<ResultadoLeituraJsonLimitado> {
  const teto = Number.isFinite(limiteBytes) && limiteBytes >= 0 ? Math.floor(limiteBytes) : 0;

  // Corte imediato pelo cabeçalho declarado (sem ler um único byte do stream).
  const contentLengthRaw = req.headers.get("content-length");
  if (contentLengthRaw !== null) {
    const limpo = contentLengthRaw.trim();
    if (/^\d+$/.test(limpo)) {
      const declarado = Number(limpo);
      if (!Number.isSafeInteger(declarado) || declarado > teto) {
        await req.body?.cancel("payload_grande").catch(() => {});
        return { ok: false, erro: "payload_grande" };
      }
    }
  }

  if (req.body === null) {
    return { ok: false, erro: "json_invalido" };
  }

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = req.body.getReader();
  } catch {
    return { ok: false, erro: "json_invalido" };
  }

  const pedacos: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > teto) {
        await reader.cancel("payload_grande").catch(() => {});
        return { ok: false, erro: "payload_grande" };
      }
      pedacos.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false, erro: "json_invalido" };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader já liberado ou cancelado
    }
  }

  let combinado: Uint8Array;
  if (pedacos.length === 0) {
    return { ok: false, erro: "json_invalido" };
  }
  if (pedacos.length === 1) {
    combinado = pedacos.at(0) as Uint8Array;
  } else {
    combinado = new Uint8Array(totalBytes);
    let deslocamento = 0;
    for (const pedaco of pedacos) {
      combinado.set(pedaco, deslocamento);
      deslocamento += pedaco.byteLength;
    }
  }

  const texto = new TextDecoder().decode(combinado);
  try {
    return { ok: true, dados: JSON.parse(texto) };
  } catch {
    return { ok: false, erro: "json_invalido" };
  }
}
