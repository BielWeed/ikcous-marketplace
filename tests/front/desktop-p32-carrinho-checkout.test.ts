/* eslint-disable security/detect-non-literal-fs-filename -- Só lê fontes locais fixas, sem entrada de usuário. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  classesDoCelular,
  classesDoCelularSemGradeDeTablet,
} from "./classes-do-celular";

const caminhos = {
  carrinho: "src/views/customer/CartView.tsx",
  checkout: "src/views/customer/CheckoutView.tsx",
  favoritos: "src/views/customer/FavoritesView.tsx",
  busca: "src/components/ui/custom/OrderSearch.tsx",
};
function literais(caminho: string) {
  const fonte = ts.createSourceFile(
    caminho,
    readFileSync(caminho, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const atributos: string[] = [];
  function visitar(no: ts.Node) {
    if (ts.isJsxAttribute(no) && no.name.getText(fonte) === "className") {
      const valores: string[] = [];
      function coletar(filho: ts.Node) {
        if (ts.isStringLiteral(filho)) valores.push(filho.text);
        else ts.forEachChild(filho, coletar);
      }
      if (no.initializer) coletar(no.initializer);
      atributos.push(valores.join(" "));
    } else ts.forEachChild(no, visitar);
  }
  visitar(fonte);
  return atributos;
}
const encontrar = (caminho: string, prefixo: string) => {
  const classe = literais(caminho).find((c) => c.startsWith(prefixo));
  expect(classe, prefixo).toBeDefined();
  return classe!;
};

describe("P32: alinhamento e resumo alcançável no computador", () => {
  it("deixa o resumo do carrinho seguir a rolagem real, abaixo das abas", () => {
    // Sem overflow-visible, sticky se prende ao invólucro que NÃO rola.
    const invólucro = encontrar(
      caminhos.carrinho,
      "relative flex w-full flex-1 flex-col overflow-hidden",
    );
    expect(invólucro.split(/\s+/)).toContain("lg:overflow-visible");
    const resumo = encontrar(caminhos.carrinho, "sticky top-24 hidden");
    expect(resumo.split(/\s+/)).toContain("lg:top-[88px]");
    // 76px de abas + 12px de respiro; não repetir os 73px do cabeçalho externo (121px até a 1.5.194).
    expect(resumo).not.toMatch(/lg:top-(?:24|0)(?:\s|$)/);
  });

  it("centraliza o cartão sem conta, sem estreitar novamente a aba Pedidos", () => {
    const busca = encontrar(caminhos.busca, "space-y-4 xs:space-y-6");
    expect(busca.split(/\s+/)).toEqual(
      expect.arrayContaining(["lg:mx-auto", "lg:w-full", "lg:max-w-2xl"]),
    );
    const abas = encontrar(caminhos.carrinho, "sticky top-[-2px]");
    const pedidos = encontrar(
      caminhos.carrinho,
      "flex w-full flex-1 flex-col px-4 pb-6 pt-0",
    );
    expect(abas).toContain(
      "lg:has-[#tab-orders[aria-selected=true]]:max-w-[1216px]",
    );
    expect(pedidos).toContain("lg:max-w-[1216px]");
    expect(abas.split(/\s+/)).toContain("lg:px-8");
    expect(pedidos.split(/\s+/)).toContain("lg:px-8");
  });

  it("alinha checkout ao primeiro cartão e preserva a altura/rolagem do P6", () => {
    const resumo = encontrar(
      caminhos.checkout,
      "hidden lg:flex lg:flex-col lg:rounded-3xl",
    );
    expect(resumo.split(/\s+/)).toContain("lg:top-6");
    expect(resumo.split(/\s+/)).not.toContain("lg:top-24");
    expect(resumo).toContain("lg:max-h-[calc(100dvh-241px)]");
    expect(resumo.split(/\s+/)).toContain("lg:overflow-y-auto");
  });

  it("retira o segundo recuo de favoritos vazio e centraliza sua mensagem", () => {
    const cabecalhos = literais(caminhos.favoritos).filter((c) =>
      c.startsWith("px-4 pb-4 pt-5"),
    );
    // O segundo cabeçalho é o estado vazio; o primeiro é a leitura em andamento.
    expect(cabecalhos).toHaveLength(2);
    expect(cabecalhos[1].split(/\s+/)).toContain("lg:px-0");
    const vazio = encontrar(
      caminhos.favoritos,
      "flex flex-col items-center px-6 pb-6 pt-10 text-center",
    );
    expect(vazio.split(/\s+/)).toEqual(
      expect.arrayContaining(["lg:px-0", "lg:items-center", "lg:text-center"]),
    );
    expect(vazio.split(/\s+/)).not.toContain("lg:items-start");
    expect(vazio.split(/\s+/)).not.toContain("lg:text-left");
    expect(
      encontrar(caminhos.favoritos, "mx-4 mt-4 border-t").split(/\s+/),
    ).toContain("lg:mx-0");
  });

  it("congela os literais de celular tocados na base 8dccb46f7", () => {
    for (const [caminho, prefixo, esperado] of [
      [
        caminhos.carrinho,
        "relative flex w-full flex-1 flex-col overflow-hidden",
        "relative flex w-full flex-1 flex-col overflow-hidden",
      ],
      [
        caminhos.carrinho,
        "sticky top-24 hidden",
        "sticky top-24 hidden w-full shrink-0 space-y-5 rounded-[18px] border border-border bg-background p-6",
      ],
      [
        caminhos.checkout,
        "hidden lg:flex lg:flex-col lg:rounded-3xl",
        "hidden",
      ],
      [caminhos.busca, "space-y-4 xs:space-y-6", "space-y-4 xs:space-y-6"],
      [
        caminhos.favoritos,
        "flex flex-col items-center px-6 pb-6 pt-10 text-center",
        "flex flex-col items-center px-6 pb-6 pt-10 text-center [html[data-theme-mode=glass]_&]:bg-card",
      ],
      [
        caminhos.favoritos,
        "mx-4 mt-4 border-t",
        "mx-4 mt-4 border-t border-border pt-6",
      ],
    ]) {
      expect(classesDoCelular(encontrar(caminho, prefixo))).toBe(esperado);
    }
    for (const classe of literais(caminhos.favoritos).filter((c) =>
      c.startsWith("px-4 pb-4 pt-5"),
    )) {
      expect(classesDoCelular(classe)).toBe("px-4 pb-4 pt-5");
    }
  });

  it("preserva a assinatura completa do celular, não o hash do arquivo", () => {
    // Mesma coleta de desktop-favoritos-e-pedidos: literais não vazios na ordem AST.
    for (const [caminho, assinatura] of [
      [
        caminhos.carrinho,
        // 27/11/2026: rodapé "Comprou sem entrar na conta?" na conta COM pedidos
        // (parágrafo novo, centrado, max-w-[300px], mt-6); nenhuma classe que já
        // existia mudou — só esse literal entrou.
        // 28/11/2026 (1.5.246): entrou só o cartão do pedido aguardando pagamento
        // no carrinho vazio; nenhuma classe antiga mudou.
        // 03/12/2026 (Trem 20, T53-E): entrou só o bloco "Carregar mais pedidos"
        // na aba Meus Pedidos (3 literais novos: contêiner, erro recuperável e
        // botão); 116 → 119 literais, nenhuma classe antiga mudou (a mesma regra
        // aplicada sem esses 3 literais devolve ad9e500d…).
        "fd558b01f622386767db810a027be171ac2ee2220505f33703a45d905c61f307",
      ],
      [
        caminhos.checkout,
        // 1.5.214: troco e seus avisos, pedido cancelado e resumo do parcelamento.
        // Selo Pix de ao menos 24 px visíveis (manual do BCB): 388 → 389
        // literais. Só entra a caixa Pix de 25 px; os outros mantêm size-5.
        // Botão de login por Tab para pagar com Pix: 389 → 390.
        // Comparado com 9d8c38a69: só o literal do novo botão entrou.
        // 1.5.232: contraste de texto de informação (só a COR muda, nenhuma classe
        // de layout): "Número do pedido"/"Pedido" zinc-400 → zinc-600 e o aviso
        // "Seus dados estão seguros" zinc-300 → zinc-600 (dark:zinc-300).
        // 26/11/2026: campo de CEP da conta sem endereço (rótulo, campo, erro, ajuda): 390 → 394, nada saiu.
        // 27/11/2026: foco depois da recusa — `outline-none` no painel da recusa
        // e nos valores do pedido (recebem foco por programa, tabIndex -1); nenhuma
        // classe de layout mudou. E a região `sr-only` que fala o total ao leitor
        // de tela (fora do fluxo, sem altura): 1 literal entrou, nada saiu.
        // 27/11/2026 (pagamento fala com o leitor de tela): `outline-none` no
        // texto do erro vermelho e no do âmbar (recebem foco por programa,
        // tabIndex -1); a região `sr-only` da troca de forma de pagamento entrou;
        // o `outline-none` do TituloQueRecebeOFoco saiu com ele para
        // src/components/checkout/TituloQueRecebeOFoco.tsx. 409 → 409 literais,
        // nenhuma classe de layout mudou (conferido contra a base 34c1d6c08).
        // 28/11/2026 (pagamento pausado barra a cobranca nova, PR #2139): botao
        // "Ver meus pedidos" no erro de pagamento pausado ("w-full rounded-xl", o
        // mesmo molde dos botoes vizinhos do erro). Nenhuma classe existente mudou.
        // Lote 715: o diálogo do recibo acrescentou `z-[130] sm:max-w-sm`
        // e `min-h-11` nos dois botões; nenhuma classe antiga mudou.
        // Trem-255 (lote 738): o aviso "O valor mudou" virou o componente
        // AvisoDeValorFinal, no fim do arquivo. Mesmas classes, só a ordem mudou.
        // Lote 746 (trem-256): o aviso "loja se preparando" no lugar do grupo de
        // pagamento (caixa âmbar, o molde do aviso de login vizinho): 399 → 400
        // literais, só ele entrou, nada saiu. Hash recalculado sobre o arquivo
        // juntado (o mesmo método reproduz a5bf8060… da base e f4521daf… do #2271).
        // Lote 752: a tela do visitante que nasce da sessão que caiu com o
        // pagamento na tela (a mesma coluna estreita das irmãs, com o painel de
        // aviso do cartão): 1 literal entrou, nenhuma classe antiga mudou.
        // Assinatura que reúne as DUAS mudanças (02/12/2026): o aviso de 100 linhas
        // + "Voltar ao carrinho" (PR do teto de linhas) e o botão "Enviando seu pedido…"
        // (PR da rede ruim). Recalculada depois do merge; nenhum dos dois hashes
        // isolados vale no resultado juntado.
        // 02/12/2026 (teto de 100 linhas do carrinho): o aviso "linhas demais" e o
        // botão "Voltar ao carrinho" entraram no Finalizar: 4 literais novos (caixa
        // âmbar, parágrafo, ícone, botão), só acréscimos. Nenhuma classe antiga
        // mudou (conferido contra o merge-base 1987489d0: o hash anterior bate lá).
        // 02/12/2026 (rede ruim): o botão "Finalizar pedido" enviando mostra o
        // círculo com "Enviando seu pedido… / Pode levar até 1 minuto" (rede lenta:
        // o envio leva até ~1 min). O círculo antigo (`size-4 animate-spin ...
        // border-primary-foreground/20`) saiu e entraram o novo círculo e os dois
        // textos; a altura h-12 do botão não muda. Nenhuma outra classe mudou.
        // 02/12/2026 (#2413, contraste AA): "Desconto" do resumo do celular
        // trocou `text-red-500` por `text-red-700` e "Sincronizando endereços..."
        // trocou `text-zinc-400` por `text-zinc-600`; nenhuma outra classe mudou
        // (a mesma regra aplicada ao arquivo com as duas trocas desfeitas devolve
        // 6d6b0f81…).
        // 02/12/2026 (aviso de 72 h da visitante, bbb2d96be): a tela "Pedido recebido!" ganhou
        // UM paragrafo (`mt-2 text-sm font-medium leading-relaxed text-zinc-500`), so para
        // quem compra sem conta: 1 literal novo, nenhuma classe antiga mudou (a mesma regra
        // aplicada ao arquivo sem esse paragrafo devolve fba0a762…).
        // 10/12/2026 (loja nova): entrou a frase "loja se preparando" na barra de
        // finalizar (paragrafo e icone), so acrescimo; nenhuma classe antiga mudou.
        // 10/12/2026 (retomada): a recarga sobre pedido encerrado ganhou a tela do
        // código que não vale mais — 402 → 406 literais, só acréscimos.
        // 11/12/2026 (1.5.304, pagamento pausado): "Falar com a loja" no erro de
        // pagamento pausado e a tela de retomada com forma de pagamento pausada
        // (aviso âmbar + o mesmo botão); só acréscimos ("rounded-xl" x2 e o
        // parágrafo "text-sm font-medium text-amber-800"), nenhuma classe antiga mudou.
        // 12/12/2026 (1.5.312): o botão de texto sublinhado vermelho do aviso de
        // dados incompletos ganhou `min-h-11 py-2` (alvo de toque de 44 px) e a
        // tela do pedido que não vale mais ganhou o literal "w-full rounded-xl";
        // nenhuma outra classe mudou.
        // 13/12/2026 (1.5.319): o botão "Ver meus pedidos" do erro de pagamento pausado
        // ganhou `min-h-11` (alvo de toque de 44 px); nenhuma outra classe mudou (a mesma
        // regra aplicada ao arquivo sem o `min-h-11` devolve 936f43a5…).
        "e4966182f5fc0ff67ce052b3e80e26188752d3ba98c6016d93a844255eaf65e3",
      ],
      [
        caminhos.favoritos,
        // A região sr-only permanece montada ao remover o último favorito.
        // Só o literal sr-only mudou de posição; as classes visíveis são idênticas.
        // 03/12/2026 (Trem 15): exibe FaixaDeCatalogoParcial ("mx-4 mb-3 lg:mx-0")
        // quando o catálogo vem parcial com erro; nenhuma classe existente mudou.
        // 10/12/2026: saiu a barra de atalhos de categoria (pedido do dono).
        "ba339b4b9785f6f236791387b1ce9b5856b24c77cbf9aef292721f4a78a73709",
      ],
      [
        caminhos.busca,
        // 1.5.218: código com menos de 6 dígitos mostra o aviso junto ao campo
        // ("text-sm text-destructive", elemento novo) e o campo ganha a borda de
        // erro só quando inválido ("aria-invalid:border-destructive"). Nenhuma
        // outra classe de celular mudou (conferido contra a base 8dccb46f7).
        // Bloco do número da loja no rastreio.
        // 12/12/2026: o aviso "Número de outro país ainda não é aceito" ganha o
        // literal "text-sm text-destructive" junto ao campo de WhatsApp; nenhuma
        // classe existente mudou.
        "f3e91cf526e1383c34acb8bbc835be912b1e9b0dcdf89f3e0b691366a601ad68",
      ],
    ]) {
      // Extração independente dos atributos agrupados, para preservar condicionais.
      // O `md:grid-cols-3` do tablet (P35) é a única classe de celular acrescentada de propósito.
      const fonte = ts.createSourceFile(
        caminho,
        readFileSync(caminho, "utf8"),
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
      expect(
        createHash("sha256").update(JSON.stringify(valores)).digest("hex"),
        `Classes móveis mudaram em ${caminho}; base 8dccb46f7`,
      ).toBe(assinatura);
    }
  });
});
