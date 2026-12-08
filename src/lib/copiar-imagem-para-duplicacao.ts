/**
 * Laudo 0109 (A2): duplicar produto reusava as MESMAS URLs do Storage — do
 * produto e das variações dele. Semanas depois, excluir a cópia movia os
 * arquivos físicos para `backup/` (`backupStorageFile` usa `.move`) e
 * reescrevia só as URLs DA CÓPIA: o ORIGINAL continuava apontando para
 * caminhos que ficaram vazios, e as fotos sumiam da vitrine e do painel sem
 * erro em lugar nenhum.
 *
 * A cura é no NASCIMENTO da cópia: cada imagem ganha arquivo próprio, com
 * sufixo `_copia_` + uuid no lugar da extensão — apagar uma das partes
 * nunca mais toca no arquivo da outra.
 *
 * Este módulo é SÓ geometria de caminho (puro, sem importar cliente
 * Supabase — importar aqui faria toda view que o toca puxar o cliente de
 * banco e quebrar testes que montam a tela sem o mock). A operação de
 * storage que usa estas funções mora em `useProducts.ts`:
 * `copiarImagemParaDuplicacao`.
 */
import { marcaDoNome, nomeMarcado } from "./piramide-da-foto-nomes";
import { gerarUuidV4 } from "./uuid-v4";

const HOST_DO_SUPABASE = /^[a-z0-9-]+\.supabase\.co$/;
const CAMINHO_PRODUTOS = "/storage/v1/object/public/products/";

function temControleOuBarraInvertida(texto: string): boolean {
  for (let i = 0; i < texto.length; i++) {
    const code = texto.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/** Caminho do arquivo no bucket `products` atrás da URL — null se a URL
 * não tem arquivo nosso (placeholder, domínio externo, outro bucket). */
export function caminhoDaImagemDoProduto(url: string): string | null {
  if (!url || temControleOuBarraInvertida(url)) return null;
  if (url.includes("placehold.co") || url.includes("placeholder")) return null;
  if (/(?:\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(url.split(/[?#]/)[0])) return null;
  let alvo: URL;
  try {
    alvo = new URL(url);
  } catch {
    return null;
  }
  if (
    alvo.protocol !== "https:" ||
    !HOST_DO_SUPABASE.test(alvo.hostname) ||
    alvo.port !== "" ||
    alvo.username !== "" ||
    alvo.password !== "" ||
    !alvo.pathname.startsWith(CAMINHO_PRODUTOS)
  ) {
    return null;
  }
  const bruto = alvo.pathname.slice(CAMINHO_PRODUTOS.length);
  if (!bruto) return null;
  let caminho: string;
  try {
    caminho = decodeURIComponent(bruto);
  } catch {
    return null;
  }
  if (
    !caminho ||
    temControleOuBarraInvertida(caminho) ||
    caminho.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
  ) {
    return null;
  }
  return caminho;
}

/** Caminho único da cópia, com o nome de SEMPRE: o sufixo `_copia_<uuid>`
 * entra no lugar da extensão (a extensão reaparece no fim). Numa foto marcada
 * a marca fica no meio e deixa de ser marca -- é o que se quer quando as
 * cópias reduzidas NÃO foram copiadas junto. */
export function caminhoDaCopiaSemMarca(caminho: string): string {
  const barra = caminho.lastIndexOf("/");
  const ponto = caminho.lastIndexOf(".");
  if (ponto > barra + 1 && ponto < caminho.length - 1) {
    const baseName = caminho.slice(0, ponto);
    const ext = caminho.slice(ponto + 1);
    return `${baseName}_copia_${gerarUuidV4()}.${ext}`;
  }
  return `${caminho}_copia_${gerarUuidV4()}`;
}

/** Caminho único da cópia. Foto MARCADA (pirâmide de cópias,
 * `piramide-da-foto-nomes.ts`): o `_copia_<uuid>` entra ANTES da marca, que
 * continua valendo (`<uuid>_copia_<x>-vw.jpg`) -- só use quando as 3 cópias
 * reduzidas também forem copiadas. Sem marca: o nome de sempre. */
export function caminhoDaCopia(caminho: string): string {
  const marcada = marcaDoNome(caminho);
  if (!marcada) return caminhoDaCopiaSemMarca(caminho);
  return nomeMarcado(
    `${marcada.base}_copia_${gerarUuidV4()}`,
    marcada.marca,
    marcada.ext,
  );
}
