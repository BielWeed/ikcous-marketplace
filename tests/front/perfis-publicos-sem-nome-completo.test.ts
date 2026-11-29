import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("nenhuma consulta do app precisa da coluna full_name em public_profiles", () => {
  const consultasInvalidas: string[] = [];
  for (const raiz of ["src", "supabase/functions"]) {
    for (const arquivo of globSync(`${raiz}/**/*.{ts,tsx,js,jsx}`)) {
      if (/(_test|\.test|\.spec)\.[jt]sx?$/.test(arquivo)) continue;
      // A lista vem de duas pastas fixas do repositório, não de entrada externa.
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      const codigo = readFileSync(arquivo, "utf8");
      // Embeds do PostgREST (incluindo os que nomeiam a FK).
      for (const [, colunas] of codigo.matchAll(
        /\bpublic_profiles\b[!\w]*\s*\(([^()]*)\)/g,
      )) {
        if (/\bfull_name\b|\*/.test(colunas)) {
          consultasInvalidas.push(`${arquivo}: relação (${colunas.trim()})`);
        }
      }
      // Na consulta direta a coluna pode estar só no filtro, não no SELECT.
      for (const [consulta] of codigo.matchAll(
        /\.from\(\s*["'`]public_profiles["'`]\s*\)[^;]*?(?=;|$)/g,
      )) {
        if (
          /\bfull_name\b/.test(consulta) ||
          /\.select\(\s*(?:\)|["'`][^"'`]*\*)/.test(consulta)
        ) {
          consultasInvalidas.push(`${arquivo}: consulta direta`);
        }
      }
    }
  }
  expect(consultasInvalidas).toEqual([]);
});
