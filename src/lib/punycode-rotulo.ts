// RFC 3492, §§ 5–6. O codec trabalha com pontos de código, não unidades UTF-16.
const BASE = 36;
const TMIN = 1;
const TMAX = 26;
const SKEW = 38;
const DAMP = 700;
const BIAS_INICIAL = 72;
const N_INICIAL = 128;
const MAX_INT = 0x7fffffff;
const DIGITOS = "abcdefghijklmnopqrstuvwxyz0123456789";

function limiar(k: number, bias: number): number {
  return Math.min(TMAX, Math.max(TMIN, k - bias));
}

function adaptar(diferenca: number, pontos: number, primeiro: boolean): number {
  let delta = Math.floor(diferenca / (primeiro ? DAMP : 2));
  delta += Math.floor(delta / pontos);
  let k = 0;
  while (delta > ((BASE - TMIN) * TMAX) / 2) {
    delta = Math.floor(delta / (BASE - TMIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - TMIN + 1) * delta) / (delta + SKEW));
}

function escalarUnicode(ponto: number): boolean {
  return ponto <= 0x10ffff && (ponto < 0xd800 || ponto > 0xdfff);
}

/** Decodifica o corpo (sem xn--), ou devolve null se o código não fecha. */
export function decodificarPunycode(corpo: string): string | null {
  const pontos: number[] = [];
  const delimitador = corpo.lastIndexOf("-");
  for (let j = 0; j < delimitador; j++) {
    const ponto = corpo.charCodeAt(j);
    if (ponto >= N_INICIAL) return null;
    pontos.push(ponto);
  }

  let cursor = delimitador > 0 ? delimitador + 1 : 0;
  let n = N_INICIAL;
  let i = 0;
  let bias = BIAS_INICIAL;
  while (cursor < corpo.length) {
    const iAnterior = i;
    let peso = 1;
    for (let k = BASE; ; k += BASE) {
      if (cursor >= corpo.length) return null;
      const caractere = corpo.charAt(cursor++);
      const digito = DIGITOS.indexOf(caractere.toLowerCase());
      if (digito < 0 || caractere.charCodeAt(0) >= N_INICIAL) return null;
      if (digito > Math.floor((MAX_INT - i) / peso)) return null;
      i += digito * peso;
      const t = limiar(k, bias);
      if (digito < t) break;
      if (peso > Math.floor(MAX_INT / (BASE - t))) return null;
      peso *= BASE - t;
    }

    const tamanho = pontos.length + 1;
    bias = adaptar(i - iAnterior, tamanho, iAnterior === 0);
    n += Math.floor(i / tamanho);
    if (!escalarUnicode(n)) return null;
    i %= tamanho;
    pontos.splice(i++, 0, n);
  }

  return pontos.map((ponto) => String.fromCodePoint(ponto)).join("");
}

/** Codifica pontos Unicode com dígitos minúsculos, sem o prefixo xn--. */
export function codificarPunycode(unicode: string): string | null {
  const pontos = Array.from(unicode, (c) => c.codePointAt(0) ?? 0);
  let corpo = "";
  for (const ponto of pontos) {
    if (!escalarUnicode(ponto)) return null;
    if (ponto < N_INICIAL) corpo += String.fromCodePoint(ponto);
  }
  const basicos = corpo.length;
  if (basicos > 0) corpo += "-";

  let escritos = basicos;
  let n = N_INICIAL;
  let delta = 0;
  let bias = BIAS_INICIAL;
  while (escritos < pontos.length) {
    let proximo = Number.POSITIVE_INFINITY;
    for (const ponto of pontos) {
      if (ponto >= n && ponto < proximo) proximo = ponto;
    }
    if (proximo - n > Math.floor((MAX_INT - delta) / (escritos + 1)))
      return null;
    delta += (proximo - n) * (escritos + 1);
    n = proximo;

    for (const ponto of pontos) {
      if (ponto < n && ++delta > MAX_INT) return null;
      if (ponto !== n) continue;

      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = limiar(k, bias);
        if (q < t) break;
        corpo += DIGITOS.charAt(t + ((q - t) % (BASE - t)));
        q = Math.floor((q - t) / (BASE - t));
      }
      corpo += DIGITOS.charAt(q);
      bias = adaptar(delta, escritos + 1, escritos === basicos);
      delta = 0;
      escritos++;
    }
    delta++;
    n++;
  }
  return corpo;
}

/** Além do codec, o e-mail exige forma canônica, sem controles nem espaços. */
export function corpoPunycodeValido(corpo: string): boolean {
  const unicode = decodificarPunycode(corpo);
  return (
    unicode !== null &&
    /\P{ASCII}/u.test(unicode) &&
    !/[\p{Cc}\p{White_Space}]/u.test(unicode) &&
    codificarPunycode(unicode) === corpo
  );
}
