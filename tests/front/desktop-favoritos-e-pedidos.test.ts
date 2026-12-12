/* eslint-disable security/detect-non-literal-fs-filename -- Lê só os caminhos fixos de fontes locais listados neste teste, nunca entrada de usuário. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { classesDoCelularSemGradeDeTablet } from "./classes-do-celular";

const arquivos = {
  favoritos: "src/views/customer/FavoritesView.tsx",
  carrinho: "src/views/customer/CartView.tsx",
  pedidos: "src/components/ui/custom/OrderList.tsx",
  busca: "src/components/ui/custom/OrderSearch.tsx",
};
const ler = (arquivo: string) => readFileSync(arquivo, "utf8");

function classes(arquivo: string) {
  const fonte = ts.createSourceFile(
    arquivo,
    ler(arquivo),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const valores: string[] = [];
  function visitar(no: ts.Node) {
    if (ts.isJsxAttribute(no) && no.name.getText(fonte) === "className") {
      function coletar(filho: ts.Node) {
        if (ts.isStringLiteral(filho)) {
          const celular = classesDoCelularSemGradeDeTablet(filho.text);
          if (celular) valores.push(celular);
        } else ts.forEachChild(filho, coletar);
      }
      if (no.initializer) coletar(no.initializer);
    } else ts.forEachChild(no, visitar);
  }
  visitar(fonte);
  return createHash("sha256").update(JSON.stringify(valores)).digest("hex");
}

describe("Favoritos e pedidos no computador", () => {
  it("preserva todas as classes abaixo de 1024px, inclusive md: e estados condicionais", () => {
    // Base 1.5.187; pedidos inclui a quebra do bairro sem espaços (17/11/2026).
    // Todos os literais de className na ordem da árvore.
    expect(classes(arquivos.favoritos)).toBe(
      // A região sr-only permanece montada ao remover o último favorito.
      // Só o literal sr-only mudou de posição; as classes visíveis são idênticas.
      // 03/12/2026 (Trem 15): exibe FaixaDeCatalogoParcial ("mx-4 mb-3 lg:mx-0")
      // quando o catálogo vem parcial com erro; nenhuma classe existente mudou.
      // 10/12/2026: saiu a barra de atalhos de categoria (pedido do dono);
      // os literais dela deixaram a árvore.
      "ba339b4b9785f6f236791387b1ce9b5856b24c77cbf9aef292721f4a78a73709",
    );
    // 27/11/2026 (3): o carrinho vazio ganha o aviso do pedido aguardando
    // pagamento ("mx-4 mt-4 min-[380px]:mx-5 md:mx-auto md:w-full
    // md:max-w-md"); nenhuma classe existente mudou.
    // 03/12/2026 (Trem 20, T53-E): a aba Meus Pedidos ganha o bloco de
    // paginação "Carregar mais pedidos" (3 literais novos: contêiner
    // "mt-4 flex flex-col items-center gap-2", alerta de erro recuperável e
    // botão "min-h-11 rounded-2xl ..."); 116 → 119 literais, nenhuma classe
    // existente mudou (sem esses 3 literais o hash volta para ad9e500d…).
    expect(classes(arquivos.carrinho)).toBe(
      "fd558b01f622386767db810a027be171ac2ee2220505f33703a45d905c61f307",
    );
    // 27/11/2026: conta sem pedidos ganha o botão "Consultar pedido feito sem
    // conta" ("mt-3 block" e o botão de texto sublinhado); nenhuma classe
    // existente mudou.
    // 27/11/2026 (2): o botão ("mt-3 block" e o botão de texto sublinhado)
    // sai da OrderList para PedidoQueNaoApareceAqui, que o chama de
    // "Consultar pedido feito em outra conta (outro e-mail)" e ganha o "Falar
    // com a loja no WhatsApp" com as MESMAS classes; o carrinho ganha o rodapé
    // fixo da conta com pedidos ("mx-auto mt-6 max-w-[300px] text-center
    // text-sm leading-relaxed text-muted-foreground"). Nenhuma classe
    // existente mudou.
    // 30/11/2026 (trem-258, #2324): a frase do cancelado sai do `map` para o
    // componente FraseDoCancelado, declarado antes da lista; o literal
    // "mt-2 min-h-7 text-[15px] leading-5 text-muted-foreground" só mudou de
    // posição na árvore. As 96 classes, ordenadas, têm o mesmo hash de antes
    // (c63a68f6...); nenhuma classe mudou.
    // 1.5.267: no cartão de pedido do Perfil, as ações podem ocupar a
    // largura da linha e o rótulo pode quebrar em telas de até 639 px.
    expect(classes(arquivos.pedidos)).toBe(
      // 10/12/2026: o pedido cancelado vira um bloco só (AvisoDoCancelado), no
      // lugar de ponto + frase + selo (pedido do dono).
      "d0dbb95c1e5b07880ccaf938bbe626b993ed51fe995a50d85c1ddfe2774dcce1",
    );
    // 1.5.218: aviso novo junto ao campo do código ("text-sm text-destructive") e a
    // borda de erro só quando inválido ("aria-invalid:border-destructive"); nenhuma
    // outra classe de celular mudou.
    // Bloco do número da loja no rastreio.
    // 12/12/2026: o aviso "Número de outro país ainda não é aceito" ganha o
    // literal "text-sm text-destructive" junto ao campo de WhatsApp; nenhuma
    // classe existente mudou.
    expect(classes(arquivos.busca)).toBe(
      "f3e91cf526e1383c34acb8bbc835be912b1e9b0dcdf89f3e0b691366a601ad68",
    );
  });

  it("mantém favoritos em linhas por categoria e dá duas colunas só no PC", () => {
    const fonte = ler(arquivos.favoritos);
    expect(fonte).toContain('layout="linha"');
    expect(fonte).toMatch(
      /<ul id={idLista} className="lg:grid lg:grid-cols-2 lg:gap-4">/,
    );
    // O contêiner centralizado vem UMA vez, da casca (`PaginaDoComputador`, no
    // App): Favoritos não é isento (`containerProprio`), então a tela não pode
    // aplicar `CONTAINER_DO_COMPUTADOR` de novo (largura e padding em dobro).
    expect(fonte).not.toContain("CONTAINER_DO_COMPUTADOR");
    expect(fonte).toContain("lg:max-w-full");
    const app = ler("src/App.tsx");
    const abaFavoritos = [
      ...app.matchAll(
        /<TabWrapper\s+active=\{currentView === "favorites"\}([^>]*)>/g,
      ),
    ];
    expect(abaFavoritos.length).toBeGreaterThan(0);
    for (const aba of abaFavoritos) {
      expect(aba[1]).not.toContain("containerProprio");
    }
  });

  it("usa a grade compartilhada nas sugestões, com respiro de PC", () => {
    const fonte = ler(arquivos.favoritos);
    expect(fonte).toMatch(
      /className={cn\(\s*"grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3",\s*GRADE_DE_PRODUTOS_NO_COMPUTADOR,\s*"lg:gap-x-6 lg:gap-y-10"/,
    );
    // A ação já está no fluxo; não introduzir posicionamento fixo.
    expect(fonte).not.toMatch(/lg:fixed/);
  });

  it("alinha as abas à largura e ao padding do conteúdo da aba ativa", () => {
    const fonte = ler(arquivos.carrinho);
    const abas = fonte.match(
      /className="([^"]*sticky top-\[-2px\][^"]*)"/,
    )?.[1];
    expect(abas).toBeDefined();
    const carrinho = fonte.match(
      /className="([^"]*mx-auto flex w-full max-w-7xl[^"]*)"/,
    )?.[1];
    const pedidos = fonte.match(
      /className="([^"]*lg:max-w-\[1216px\][^"]*)"/,
    )?.[1];
    expect(carrinho).toBeDefined();
    expect(pedidos).toBeDefined();
    const tokens = abas!.split(/\s+/);
    for (const token of ["lg:mx-auto", "lg:w-full", "lg:px-8"]) {
      expect(tokens).toContain(token);
    }
    for (const [id, conteudo] of [
      ["tab-cart", carrinho!],
      ["tab-orders", pedidos!],
    ]) {
      const largura = conteudo
        .split(/\s+/)
        .find((token) => /^(?:lg:)?max-w-/.test(token));
      expect(largura).toBeDefined();
      expect(tokens).toContain(
        `lg:has-[#${id}[aria-selected=true]]:${largura!.replace(/^lg:/, "")}`,
      );
      expect(conteudo.split(/\s+/)).toContain("lg:px-8");
    }
  });

  it("pedidos viram linhas largas sem esconder situação ou ações", () => {
    const fonte = ler(arquivos.pedidos);
    expect(fonte).toContain("lg:grid-cols-1");
    expect(fonte).toContain("lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
    expect(fonte).toContain("lg:col-span-2");
    expect(fonte).toContain('data-testid="order-status-panel"');
    expect(fonte).toContain('data-testid="order-card-open"');
    expect(ler(arquivos.carrinho)).toContain("lg:max-w-[1216px]");
    expect(ler(arquivos.busca)).toContain("lg:max-w-2xl");
  });
});
