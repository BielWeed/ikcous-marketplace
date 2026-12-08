import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

it("carrega uma folha CSS válida para o desktop de Cupons", () => {
  const arquivo = "src/components/admin/coupons/cupons-desktop.css";
  expect(() =>
    postcss.parse(readFileSync(arquivo, "utf8"), { from: arquivo }),
  ).not.toThrow();
});
