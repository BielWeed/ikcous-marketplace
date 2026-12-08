// O COFRE do vigia de gasto do Supabase (08/12/2026). O repositório é PÚBLICO:
// artefato, issue e comentário são lidos por qualquer um. Tudo que carrega número
// ou ref de loja sai daqui CIFRADO: o arquivo de estado (artefato) e os valores do
// último aviso (o marcador oculto da issue). Só `node:crypto`. O teste é
// tests/ci_vigia_de_gasto_coletar_test.ts.
//
// A CHAVE: o segredo VIGIA_CHAVE_ESTADO (32 bytes aleatórios em base64), que só o
// passo da coleta recebe. Não tem relação com o token do Supabase: trocar o token
// não perde o histórico. Dela saem (HKDF-SHA256, com a versão no `info`) uma chave
// para o estado e outra para o marcador, para um texto nunca valer no lugar do
// outro. AES-256-GCM com IV aleatório de 12 bytes a cada gravação; a etiqueta de
// 16 bytes é exigida inteira. O formato é base64 de `iv | etiqueta | dados`.
//
// O TAMANHO também conta coisas (quantas lojas, de que ordem é o valor): o texto é
// completado com espaços (o JSON os ignora) até um múltiplo do bloco.
//
// A TRANSIÇÃO: o estado em claro (versão 1), gravado antes desta cifra, é lido até
// 15/12/2026, para os dias do ciclo não se perderem. Depois disso é ilegível, para
// um arquivo em claro nunca mais ser aceito no lugar do cifrado.
import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

export const NOME_DA_CHAVE = "VIGIA_CHAVE_ESTADO";
export const BLOCO_DO_ESTADO = 65_536;
export const BLOCO_DO_MARCADOR = 1_024;
export const ESTADO_EM_CLARO_ATE = "2026-12-15";
const USO_DO_ESTADO = "ikcous/vigia-de-gasto/estado/v1";
const USO_DO_MARCADOR = "ikcous/vigia-de-gasto/marcador/v1";
const ALGORITMO = "aes-256-gcm";
const BYTES_DA_CHAVE = 32;
const BYTES_DO_IV = 12;
const BYTES_DA_ETIQUETA = 16;
const INICIO_DOS_DADOS = BYTES_DO_IV + BYTES_DA_ETIQUETA;
const RE_CHAVE_EM_BASE64 = /^[A-Za-z0-9+/_-]{43}=?$/;

/** Os 32 bytes da chave, ou `null` se o segredo falta ou não tem esse formato. */
export function lerChave(env) {
  const { [NOME_DA_CHAVE]: valor } = env ?? {};
  if (typeof valor !== "string") return null;
  const texto = valor.trim();
  if (!RE_CHAVE_EM_BASE64.test(texto)) return null;
  const bytes = Buffer.from(texto, "base64");
  return bytes.length === BYTES_DA_CHAVE ? bytes : null;
}

const derivar = (chave, uso) =>
  Buffer.from(hkdfSync("sha256", chave, Buffer.alloc(0), uso, BYTES_DA_CHAVE));

function cifrar(texto, chave, uso, bloco) {
  if (chave?.length !== BYTES_DA_CHAVE) {
    throw new TypeError("sem a chave da cifra nada é gravado");
  }
  const claro = Buffer.from(texto, "utf8");
  const cheio = Buffer.alloc(Math.ceil(claro.length / bloco) * bloco, " ");
  claro.copy(cheio);
  const iv = randomBytes(BYTES_DO_IV);
  const cifra = createCipheriv(ALGORITMO, derivar(chave, uso), iv, {
    authTagLength: BYTES_DA_ETIQUETA,
  });
  const dados = Buffer.concat([cifra.update(cheio), cifra.final()]);
  return Buffer.concat([iv, cifra.getAuthTag(), dados]).toString("base64");
}

/** O texto claro, ou `null` (chave errada, arquivo alterado ou cortado). */
function decifrar(cifrado, chave, uso) {
  if (typeof cifrado !== "string" || chave?.length !== BYTES_DA_CHAVE) {
    return null;
  }
  const bytes = Buffer.from(cifrado, "base64");
  if (bytes.length <= INICIO_DOS_DADOS) return null;
  try {
    const cifra = createDecipheriv(
      ALGORITMO,
      derivar(chave, uso),
      bytes.subarray(0, BYTES_DO_IV),
      { authTagLength: BYTES_DA_ETIQUETA },
    );
    cifra.setAuthTag(bytes.subarray(BYTES_DO_IV, INICIO_DOS_DADOS));
    return Buffer.concat([
      cifra.update(bytes.subarray(INICIO_DOS_DADOS)),
      cifra.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/** O texto do artefato de estado. Lança se não houver chave (nunca grava em claro). */
export function fecharEstado(estado, chave) {
  const cifrado = cifrar(
    JSON.stringify(estado),
    chave,
    USO_DO_ESTADO,
    BLOCO_DO_ESTADO,
  );
  return `${JSON.stringify({ versao: 2, cifrado })}\n`;
}

/** `{ texto }` com o estado em JSON, ou `{ erro }` se o arquivo não abre. */
export function abrirEstado(texto, chave, hoje) {
  const naoAbre = { erro: "o arquivo de estado não abre" };
  let bruto;
  try {
    bruto = JSON.parse(texto);
  } catch {
    return naoAbre;
  }
  if (bruto?.versao === 1 && hoje <= ESTADO_EM_CLARO_ATE) return { texto };
  const claro =
    bruto?.versao === 2 ? decifrar(bruto.cifrado, chave, USO_DO_ESTADO) : null;
  return claro === null ? naoAbre : { texto: claro };
}

/** Os valores do aviso de agora, para o marcador oculto da issue. */
export function fecharMarcador(valores, chave) {
  return cifrar(
    JSON.stringify(valores),
    chave,
    USO_DO_MARCADOR,
    BLOCO_DO_MARCADOR,
  );
}

/** Os valores do último aviso; `{}` (nada avisado) se o marcador não abre. */
export function abrirMarcador(cifrado, chave) {
  const claro = decifrar(cifrado, chave, USO_DO_MARCADOR);
  if (claro === null) return {};
  try {
    const valores = JSON.parse(claro);
    const bons = Object.values(valores).every(
      (v) => Number.isFinite(v) && v >= 0,
    );
    return bons ? valores : {};
  } catch {
    return {};
  }
}
