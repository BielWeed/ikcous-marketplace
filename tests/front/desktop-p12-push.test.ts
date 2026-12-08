import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const fonte = readFileSync("src/views/admin/AdminPushView.tsx", "utf8");
const css = readFileSync("src/views/admin/clientes-desktop.css", "utf8");

describe("composição do aviso no painel", () => {
  it("usa uma coluna na área estreita e só abre a segunda quando há espaço", () => {
    expect(fonte).toContain('className="clientes-aviso-composicao');
    expect(fonte).toContain('className="clientes-aviso-previa');
    expect(css).toMatch(
      /@media \(width >= 1024px\) \{[\s\S]*?\.clientes-aviso-composicao \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(css).toMatch(
      /@container aviso-clientes \(width >= 55rem\) \{\s*\.clientes-aviso-composicao \{\s*grid-template-columns: minmax\(0, 1fr\) minmax\(17rem, 34%\);/,
    );
  });

  it("mantém a prévia e o envio na coluna lateral somente com espaço suficiente", () => {
    const largo = css.split("@container aviso-clientes (width >= 55rem)")[1];
    expect(largo).toMatch(/\.clientes-aviso-previa \{\s*grid-area: 1 \/ 2;/);
    expect(largo).toMatch(
      /\.clientes-aviso-envio \{\s*grid-area: 2 \/ 2 \/ span 2;/,
    );
    expect(fonte).toContain('aria-label="Mensagem"');
    expect(fonte).toContain('aria-label="Quem recebe"');
    expect(fonte).toContain('titulo="Ao tocar na mensagem"');
    expect(fonte).toContain('id="push-custom-path"');
  });
});
