// Para onde vai a CÓPIA DE SEGURANÇA da arte de um banner antes de ela sair do
// armazenamento (banner excluído, ou arte trocada ao editar).
//
// Produto já faz isto (`useProducts.backupStorageFile`: copia para `backup/`
// antes de soltar a foto). Banner apagava a linha E o arquivo de vez: sem
// cópia, sem lixeira e fora do livro de registro. A lojista que excluía o
// banner errado perdia a arte.
//
// PURO e sem import: só decide o caminho. Quem copia e quem apaga é o hook.

export type RotaDoBackupDaArte =
  /** Arquivo do bucket `banners`: copia `origem` para `destino` e só então apaga. */
  | { tipo: "copiar"; origem: string; destino: string }
  /** Já é uma cópia de segurança: nem copia, nem apaga. */
  | { tipo: "backup" }
  /** Não é um arquivo do bucket `banners` (placeholder, outro host/bucket): o
   * hook segue o caminho de sempre. */
  | { tipo: "fora" };

const CAMINHO_DO_BUCKET = "/storage/v1/object/public/banners/";

/**
 * @param agora relógio em ms (entra no nome da cópia: a mesma arte apagada duas
 *   vezes, em dias diferentes, não sobrescreve a cópia anterior).
 */
export function rotaDoBackupDaArte(
  imageUrl: string | null | undefined,
  agora: number,
): RotaDoBackupDaArte {
  if (typeof imageUrl !== "string" || imageUrl === "") return { tipo: "fora" };
  // Imagem de enfeite ("placeholder"): `deleteStorageFileByUrl` já a ignora, e
  // guardar cópia dela só encheria o backup/.
  if (imageUrl.includes("placeholder")) return { tipo: "fora" };
  let alvo: URL;
  try {
    alvo = new URL(imageUrl);
  } catch {
    return { tipo: "fora" };
  }
  if (!alvo.pathname.startsWith(CAMINHO_DO_BUCKET)) return { tipo: "fora" };
  let caminho: string;
  try {
    caminho = decodeURIComponent(alvo.pathname.slice(CAMINHO_DO_BUCKET.length));
  } catch {
    return { tipo: "fora" };
  }
  if (caminho === "") return { tipo: "fora" };
  if (caminho.startsWith("backup/")) return { tipo: "backup" };
  // O envio grava na raiz do bucket. Pasta, `..` ou barra invertida não são
  // nome nosso: segue o caminho de sempre (que olha só o último pedaço).
  if (caminho.includes("/") || caminho.includes("\\") || caminho.includes(".."))
    return { tipo: "fora" };

  const ponto = caminho.lastIndexOf(".");
  const nome = ponto > 0 ? caminho.slice(0, ponto) : caminho;
  const ext = ponto > 0 ? caminho.slice(ponto) : "";
  return {
    tipo: "copiar",
    origem: caminho,
    destino: `backup/${nome}_${agora}${ext}`,
  };
}
