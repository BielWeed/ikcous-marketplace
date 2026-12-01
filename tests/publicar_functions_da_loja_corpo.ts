// @ts-nocheck
/**
 * Leitor do scripts/publicacao/publicar-functions-da-loja.sh para os testes que
 * medem o publicar-functions.yml como texto (não é um teste: o nome não
 * termina em _test, o `deno test tests/` não o roda sozinho).
 *
 * Desde 01/12/2026 (T1-bis do plano E2 "um disparo por versão") o corpo dos
 * passos da validação e do ramo da loja assinante mora no arquivo, uma etapa
 * por passo, e o passo chama `bash scripts/publicacao/publicar-functions-da-loja.sh
 * <etapa>`. `expandirWorkflow` devolve o workflow com cada chamada trocada pelo
 * corpo da etapa, na forma que o passo tinha (`run: <linha>` ou `run: |` e o
 * bloco): é o que o runner executa, e os testes que extraíam o corpo do YAML
 * continuam medindo o código que roda, não a linha que o chama.
 */

export const ARQUIVO_DA_LOJA =
  "scripts/publicacao/publicar-functions-da-loja.sh";

/** A ordem dos passos da loja assinante no workflow (depois do `alvo`, que é
 * de todas as lojas). */
export const ETAPAS_DA_LOJA = Object.freeze([
  "conferir-segredo",
  "no-ar-antes",
  "prova",
  "publicar",
  "publicado",
]);

/** O corpo de uma etapa: as linhas entre `# CORPO <etapa> INICIO` e
 * `# CORPO <etapa> FIM`, sem o recuo comum. */
export function corpoDaEtapa(sh: string, etapa: string): string {
  const linhas = sh.split(/\r?\n/);
  const inicio = linhas.findIndex(
    (l) => l.trim() === `# CORPO ${etapa} INICIO`,
  );
  const fim = linhas.findIndex(
    (l, i) => i > inicio && l.trim() === `# CORPO ${etapa} FIM`,
  );
  if (inicio < 0 || fim < 0)
    throw new Error(
      `${ARQUIVO_DA_LOJA}: etapa ${etapa} sem os marcadores do corpo`,
    );
  const corpo = linhas.slice(inicio + 1, fim);
  const cheias = corpo.filter((l) => l.trim() !== "");
  if (cheias.length === 0)
    throw new Error(`${ARQUIVO_DA_LOJA}: etapa ${etapa} com corpo vazio`);
  const recuo = Math.min(...cheias.map((l) => l.match(/^ */)[0].length));
  return corpo.map((l) => (l.trim() === "" ? "" : l.slice(recuo))).join("\n");
}

const RE_CHAMADA =
  /^( *)run: bash scripts\/publicacao\/publicar-functions-da-loja\.sh ([a-z-]+)$/;

/** As etapas que o workflow chama, na ordem do arquivo. */
export function etapasChamadas(yaml: string): string[] {
  return yaml
    .split(/\r?\n/)
    .map((l) => RE_CHAMADA.exec(l)?.[2])
    .filter(Boolean);
}

/** O workflow com cada chamada ao arquivo trocada pelo corpo da etapa. */
export function expandirWorkflow(yaml: string, sh: string): string {
  return yaml
    .split(/\r?\n/)
    .flatMap((l) => {
      const m = RE_CHAMADA.exec(l);
      if (!m) return [l];
      const corpo = corpoDaEtapa(sh, m[2]).split("\n");
      if (corpo.length === 1) return [`${m[1]}run: ${corpo[0]}`];
      return [
        `${m[1]}run: |`,
        ...corpo.map((c) => (c === "" ? "" : `${m[1]}  ${c}`)),
      ];
    })
    .join("\n");
}

/** Lê o workflow e o arquivo do disco (raiz do repositório) e expande. */
export function workflowExpandido(raiz: string): string {
  const yaml = Deno.readTextFileSync(
    `${raiz}/.github/workflows/publicar-functions.yml`,
  );
  const sh = Deno.readTextFileSync(`${raiz}/${ARQUIVO_DA_LOJA}`);
  return expandirWorkflow(yaml, sh);
}
