import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Só classes: guarda as âncoras exatas sem envolver os fluxos de autenticação.
describe("dicas do cadastro e legendas das notas legíveis", () => {
  const auth = readFileSync("src/views/shared/AuthView.tsx", "utf8");
  const produto = readFileSync("src/views/customer/ProductView.tsx", "utf8");

  it("as seis dicas dos campos usam zinc-500 sobre o fundo claro", () => {
    expect(auth.match(/placeholder:text-zinc-500/g)).toHaveLength(6);
    expect(auth).not.toContain("placeholder:text-zinc-300");
  });

  it("Não recebeu? e E-mail errado? têm 12 px e zinc-600", () => {
    const legendas = [
      ...auth.matchAll(
        /<p className="([^"]*)">\s*(?:Não recebeu\?|E-mail errado\?)/g,
      ),
    ];
    expect(legendas).toHaveLength(3);
    for (const [, classes] of legendas) {
      expect(classes.split(" ")).toContain("text-xs");
      expect(classes.split(" ")).toContain("text-zinc-600");
    }
  });

  // O resumo das avaliações é um cartão CLARO (09/12/2026; antes era um painel
  // escuro e estas legendas usavam zinc-400). Sobre o branco, zinc-400 não
  // passa de 2,6:1: as legendas usam o token do tema (muted-foreground ≈
  // zinc-500) e nunca os cinzas claros.
  it.each([
    [
      "total de avaliações",
      /<span className="([^"]*)">\s*\{reviewCount\}\{" "\}/,
    ],
    ["estrela", /<span className="([^"]*)">\s*\{star\}/],
  ] as const)(
    "%s usa text-muted-foreground e pelo menos text-xs no cartão claro",
    (_, ancora) => {
      const achado = produto.match(ancora);
      expect(achado).not.toBeNull();
      const classes = achado![1].split(" ");
      expect(classes).toContain("text-muted-foreground");
      expect(classes).toContain("text-xs");
      expect(classes).not.toContain("text-zinc-300");
      expect(classes).not.toContain("text-zinc-400");
    },
  );

  it("contagem por estrela nunca usa cinza claro: zero é text-muted-foreground, o resto é mais escuro", () => {
    const achado = produto.match(
      /"w-7 text-right text-xs tabular-nums",\s*count > 0\s*\? "([^"]*)"\s*: "([^"]*)"/,
    );
    expect(achado).not.toBeNull();
    expect(achado![1]).toBe("text-foreground/80");
    expect(achado![2]).toBe("text-muted-foreground");
  });
});
