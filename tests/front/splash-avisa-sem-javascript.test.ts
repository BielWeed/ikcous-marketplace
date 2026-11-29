// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("deixa no HTML do splash uma orientação que aparece por CSS após pelo menos 20 s", () => {
  const html = readFileSync(resolve("index.html"), "utf8");
  const pagina = new DOMParser().parseFromString(html, "text/html");
  const aviso = pagina.querySelector(
    "#silent-guardian-loader .splash-aviso-demora",
  );
  expect(aviso?.textContent?.trim()).toBe(
    "Não abriu? Puxe a tela para baixo ou recarregue a página.",
  );
  expect(aviso?.querySelector("script, style, [style]")).toBeNull();
  expect(aviso?.outerHTML).not.toMatch(/\son[a-z]+=/i);
  expect(
    pagina.querySelector('link[rel="stylesheet"][href="/loading.css"]'),
  ).not.toBeNull();

  const css = readFileSync(resolve("public/loading.css"), "utf8");
  const regra = css.match(/\.splash-aviso-demora\s*\{([^}]+)\}/)?.[1] ?? "";
  expect(regra).toMatch(/visibility:\s*hidden/);
  expect(regra).toMatch(/opacity:\s*0\s*;/);
  expect(regra).toMatch(/animation-name:\s*mostrar-aviso-do-splash\s*;/);
  expect(regra).toMatch(/animation-fill-mode:\s*forwards/);
  const atrasoEmSegundos = Number(
    regra.match(/animation-delay:\s*([\d.]+)s/)?.[1],
  );
  // O guardian tira o splash aos 20 s (some aos 20,5 s com o fade): o aviso
  // tem de nascer depois disso, senão pisca durante a saída.
  expect(atrasoEmSegundos).toBeGreaterThan(20.5);
  const final = css.match(
    /@keyframes\s+mostrar-aviso-do-splash\s*\{\s*to\s*\{([^}]+)\}/,
  )?.[1];
  expect(final).toMatch(/visibility:\s*visible/);
  expect(final).toMatch(/opacity:\s*1\s*;/);
});
