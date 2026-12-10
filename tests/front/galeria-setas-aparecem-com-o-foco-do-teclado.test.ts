// Contrato de teclado da galeria de fotos do produto. As setas foram removidas
// (não há mais botão invisível dependente de hover); quem navega pelo teclado
// alcança a faixa rolável e as miniaturas com anel de foco visível.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const fonte = (arquivo: string) =>
  readFileSync(resolve(process.cwd(), arquivo), "utf8");

describe("GaleriaDoProduto — navegação por teclado sem setas invisíveis", () => {
  const galeria = fonte("src/components/ui/custom/GaleriaDoProduto.tsx");

  it("não há mais setas escondidas por hover na galeria", () => {
    expect(galeria).not.toContain('aria-label="Foto anterior"');
    expect(galeria).not.toContain('aria-label="Próxima foto"');
    expect(galeria).not.toContain("hover-hover:opacity-0");
  });

  it("as miniaturas laterais e a faixa mostram foco visível de teclado", () => {
    expect(galeria).toContain(
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-legivel focus-visible:ring-offset-1",
    );
    expect(galeria).toContain(
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
    );
  });

  it("controle: o contêiner externo da galeria continua sendo o `group`", () => {
    expect(galeria).toContain('"group relative aspect-[4/3]');
  });
});
