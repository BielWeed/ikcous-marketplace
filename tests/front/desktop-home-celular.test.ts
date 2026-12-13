/* eslint-disable security/detect-non-literal-fs-filename -- lê somente fontes locais enumeradas por este teste, sem caminhos de entrada externa */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

// SHA256 das classes originais de CADA atributo JSX className, na ordem da
// árvore, antes da P3. Não depende do HEAD futuro. Só desktop é descartado;
// uma mudança de celular/tablet em qualquer cartão/ramo quebra a referência.
const BASE: Record<string, string> = {
  // 29/11/2026: entrou o botão de pausar/retomar os banners (mockup A
  // aprovado pelo dono); nenhuma classe antiga mudou.
  // 01/12/2026: o dono pediu para tirar esse botão (o banner passa a parar só
  // ao segurar o dedo); saem as 2 classes do botão e nenhuma outra muda.
  "components/ui/custom/BannerCarousel.tsx":
    "1e79d998d2f81179ad172b8a3abef40f9e30e96d0284a2209a5a6546c5095555",
  // 13/12/2026 (letra grande): os 2 literais do botão/esqueleto ganham
  // "max-lg:h-auto max-lg:min-h-[80px]" (o nome sumia a 130%); nada mais muda.
  "components/ui/custom/CategoryFilter.tsx":
    "8b1c25ea466c25d9885aac21f5d2fbd0093dc0af074bee636f31c60399bf940d",
  "components/ui/custom/InfoBlockCarousel.tsx":
    "dae8611c08bb6eca49261c4f70c59d91acb13fb38d2db976d9f787dae8862c7f",
  // 27/11/2026: o preço do cartão ganha 1 className novo, "whitespace-nowrap" no
  // número (só quebra entre o "R$" e o número); nenhuma classe antiga mudou.
  // 09/12/2026: pedido do dono -- "% OFF" e "Restam N" saem das pastilhas
  // brancas sobre a foto e viram duas pílulas numa linha própria depois do
  // preço (saem as 2 classes das pastilhas; entram a linha e o espaçador).
  // 09/12/2026 (2): cartão ainda mais compacto, desenho aprovado pelo dono --
  // o "% OFF" vira pílula pequena (20 px) na linha do preço antigo e o
  // estoque vira texto pequeno sob o preço (saem as classes da linha de
  // pílulas; entram as das duas linhas de altura reservada); cartão 310 px
  // (era 290) e reserva da seção 412 px (era 392), no cartão e no esqueleto.
  "components/ui/custom/OfertasCompactas.tsx":
    "850d2fc7fb72e110428cd8372fe706e9ff5665bf0eca210cee14e32e6d7a0e47",
  "components/ui/custom/OfertasCompactasEsqueleto.tsx":
    "f9aa1bf8bba64eed53e435d082c0f954cc8bbe2143f1ecfb02116763b6fc587b",
  "components/ui/custom/OfertasLateral.tsx":
    "b701e70c400433d7c4d552709e1aa396c521cc60d47ec3afcfb16dcd90450d03",
  "components/ui/custom/OfertasLateralDuplo.tsx":
    "252c9f0e995b8903eceabb3d941833ce88acb07598cbad5b40f1e270bf44351d",
  "components/ui/custom/OfertasLateralDuploEsqueleto.tsx":
    "5f08f1fc7875a54e49755b41e151ed875c14d036ae2908b533488edc55dd1cc8",
  "components/ui/custom/OfertasLateralEsqueleto.tsx":
    "402b61e49185ba12ab5e843dad2e1583034c9911bfd552a1e75d7f17d0151907",
  "components/ui/custom/PremiumOffers.tsx":
    "2690b37164e472b758fcff2bd36cefab24b48d2a5952f4f348a5fb057a053155",
  "components/ui/custom/ProductList.tsx":
    "a548e94b10a5b942d83e6ebdf5613fccbf13e956430ce2ffcffd8b8431708940",
  // 25/11/2026 (1.5.234): o bloco "Horário de atendimento" do celular ficou compacto, a pedido do dono (ocupava ~200 px); só essa lista mudou.
  "views/customer/HomeView.tsx":
    // 28/11/2026 (1.5.246): entrou só o cartão do pedido aguardando pagamento
    // ("mx-3 mb-2 mt-3 sm:mx-4 lg:mx-0"); nenhuma classe antiga mudou.
    // 29/11/2026 (#2171): entrou só a reserva do banner do rodapé pendente
    // ("w-full py-4" + esqueleto "aspect-[2/1] ..."); nenhuma classe antiga mudou.
    // 02/12/2026: entrou só o botão "Falar com a loja no WhatsApp" da vitrine
    // sem produto ("mx-auto mt-6 h-auto min-h-12 max-w-xs whitespace-normal
    // py-2 not-italic"); as 106 classes antigas seguem iguais e na mesma ordem.
    // 02/12/2026 (#2398): entrou só a faixa de lista incompleta
    // ("mx-3 mb-2 mt-3 sm:mx-4 lg:mx-0") e a linha da ordem por preço
    // ("mb-2 text-xs text-zinc-600"); nenhuma classe antiga mudou.
    // 12/12/2026 (1.5.315): entrou só a faixa da cópia sem resposta da loja
    // ("mx-3 mb-2 mt-3 sm:mx-4 lg:mx-0"); nenhuma classe antiga mudou.
    // 13/12/2026 (letra grande): a faixa ganha "max-lg:h-auto
    // max-lg:min-h-[88px]" e o botão Filtros "max-lg:h-auto
    // max-lg:min-h-[80px]"; nenhuma outra classe mudou.
    "950d0561c56c67c3f17906007a54aa9183445843142b3ef8be6f287d543abfcb",
};

for (const [arquivo, esperado] of Object.entries(BASE)) {
  it(`celular/tablet preservados: ${arquivo}`, () => {
    const fonte = readFileSync(
      new URL(`../../src/${arquivo}`, import.meta.url),
      "utf8",
    );
    const arvore = ts.createSourceFile(
      arquivo,
      fonte,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const classes: string[] = [];
    const valor = (no: ts.Node) => {
      if (
        ts.isStringLiteral(no) ||
        ts.isNoSubstitutionTemplateLiteral(no) ||
        ts.isTemplateHead(no) ||
        ts.isTemplateMiddle(no) ||
        ts.isTemplateTail(no)
      ) {
        const celular = classesDoCelular(no.text);
        if (celular) classes.push(celular);
      }
      ts.forEachChild(no, valor);
    };
    const visitar = (no: ts.Node) => {
      if (
        ts.isJsxAttribute(no) &&
        no.name.getText(arvore) === "className" &&
        no.initializer
      )
        valor(no.initializer);
      else ts.forEachChild(no, visitar);
    };
    visitar(arvore);
    expect(classes.length).toBeGreaterThan(0);
    expect(
      createHash("sha256").update(JSON.stringify(classes)).digest("hex"),
    ).toBe(esperado);
  });
}
