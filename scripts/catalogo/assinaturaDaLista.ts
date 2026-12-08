// A assinatura da lista que a lojista aprovou: SHA-256 do conteúdo em ordem
// estável. Entra a lista inteira (com o `ref` da loja de destino) e o SHA-256
// de cada foto que ela usa: foto trocada na pasta depois da aprovação é outro
// número, e o carregador recusa.
//
// Sem disco e sem rede: quem chama lê os arquivos e entrega os SHA-256.
import { createHash } from "node:crypto";
import { conferirLista } from "./listaDoCatalogo.ts";

const RE_SHA256 = /^[0-9a-f]{64}$/;

/** JSON com as chaves em ordem de código: o mesmo conteúdo, o mesmo texto. */
function textoEstavel(v: unknown): string {
  if (v === null || typeof v === "string" || typeof v === "boolean") {
    return JSON.stringify(v);
  }
  if (typeof v === "number" && Number.isFinite(v)) return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(textoEstavel).join(",")}]`;
  if (typeof v === "object") {
    const campos = Object.entries(v)
      .filter(([, valor]) => valor !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(
        ([chave, valor]) => `${JSON.stringify(chave)}:${textoEstavel(valor)}`,
      );
    return `{${campos.join(",")}}`;
  }
  throw new Error("a lista tem um valor que não dá para assinar");
}

/**
 * @param lista a lista como saiu do JSON.parse
 * @param fotos caminho (como está na lista) -> SHA-256 do arquivo
 */
export function assinaturaDaLista(
  lista: unknown,
  fotos: ReadonlyMap<string, string>,
): string {
  const caminhos = conferirLista(lista).itens.flatMap((i) => i.fotos);
  const dasFotos = [...new Set(caminhos)].map((caminho) => {
    const sha = fotos.get(caminho) ?? "";
    if (!RE_SHA256.test(sha)) {
      throw new Error(`falta o SHA-256 da foto ${caminho}`);
    }
    return [caminho, sha];
  });
  return createHash("sha256")
    .update(textoEstavel({ lista, fotos: Object.fromEntries(dasFotos) }))
    .digest("hex");
}
