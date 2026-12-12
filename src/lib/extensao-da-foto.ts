const EXTENSAO_POR_TIPO: ReadonlyMap<string, string> = new Map([
  ["image/jpeg", "jpg"],
  ["image/jpg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
  ["image/avif", "avif"],
]);

const EXTENSAO_SEGURA = /^[A-Za-z0-9]{2,5}$/;

/**
 * Extensão segura para gravar a foto no Storage (`${base}.${ext}`).
 * Deriva primeiro do MIME (`pronto.type`); sem tipo reconhecido, aceita a
 * extensão do nome apenas quando casa `^[A-Za-z0-9]{2,5}$`; senão cai em `jpg`.
 */
export function extensaoDaFoto(arquivo: Pick<File, "name" | "type">): string {
  const tipo = arquivo.type.split(";")[0]?.trim().toLowerCase() ?? "";
  const doTipo = EXTENSAO_POR_TIPO.get(tipo);
  if (doTipo) return doTipo;

  const ponto = arquivo.name.lastIndexOf(".");
  if (ponto > 0) {
    const doNome = arquivo.name.slice(ponto + 1);
    if (EXTENSAO_SEGURA.test(doNome)) return doNome.toLowerCase();
  }

  return "jpg";
}
