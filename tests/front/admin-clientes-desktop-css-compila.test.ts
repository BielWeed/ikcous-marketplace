import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

it("o PostCSS lê a folha das telas de Clientes", () => {
  const folha = "src/views/admin/clientes-desktop.css";
  expect(() =>
    postcss.parse(readFileSync(folha, "utf8"), { from: folha }),
  ).not.toThrow();
});
