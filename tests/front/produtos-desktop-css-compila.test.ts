import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

// Vitest pode renderizar as telas sem processar o CSS que o Vite entrega.
it.each([
  "src/components/admin/products/catalogo-produtos.css",
  "src/components/admin/products/formulario-produto.css",
  "src/components/admin/categorias/gerenciar-categorias-desktop.css",
  "src/views/admin/fornecedores-desktop.css",
])("PostCSS lê a folha de apresentação %s", (arquivo) => {
  expect(() =>
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos fixos na tabela de folhas locais acima.
    postcss.parse(readFileSync(arquivo, "utf8"), { from: arquivo }),
  ).not.toThrow();
});
