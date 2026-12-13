// O PORTÃO DE TAMANHO MEDE POR ARQUIVO — frente tooling, tarefa
// size-limit-16 (A12.2 do plano; decisão D8 do dono: NÃO mudar o teto de
// 800 kB, corrigir a medida).
//
// O DEFEITO: a entrada de JS do `.size-limit.cjs` não passava `webpack:
// false` (a de CSS passava). Sem isso o size-limit jogava os ~107 chunks
// num projeto webpack vazio, re-minificava e comprimia UMA VEZ em brotli —
// medindo o bundle FUNDIDO (608 kB) enquanto o que o CDN entrega de verdade
// são respostas brotli independentes por arquivo (~777 kB somados). São 170
// kB de "folga" que não existem: o portão aprovava no papel uma biblioteca
// nova de leitor de código de barras que, na entrega real, estouraria o teto.
//
// POR QUE O TESTE LÊ O ARQUIVO E NÃO RODA O SIZE: `npm run size` exige um
// build completo antes (minutos) e o CI já o roda como job próprio — o que
// este teste trava permanentemente é a FORMA da medida (por arquivo, sem
// webpack, sem medida de tempo) e o TETO (800 kB, decisão D8; abaixar ou
// subir o teto é outro PR, com número medido no CI, e quebra este teste de
// propósito).
//
// 26/09/2026 — decisão do dono ("dividir o portão", depois "Painel 450 ·
// cliente 550"): o teto único de 800 kB virou DOIS, classificados pelo grafo
// real do Rollup (`scripts/portaoDividido.ts`): o JS que qualquer visitante
// pode baixar (cliente, 550 kB) e o JS que só existe atrás do `is_admin`
// (painel, 450 kB). A forma da medida continua a mesma: por arquivo, sem
// webpack, sem medida de tempo.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const configTexto = readFileSync(".size-limit.cjs", "utf-8");

/** Recorta o objeto de configuração que contém a âncora (do `{` da linha
 * dele até o `}` que o fecha) — sem regex, porque o path é template
 * literal (`${output}`) e as chaves do placeholder confundem qualquer
 * `[^{}]*`. */
function entrada(ancora: string): string {
  const meio = configTexto.indexOf(ancora);
  expect(meio).toBeGreaterThan(-1);
  const inicio = configTexto.lastIndexOf("{", meio);
  const fim = configTexto.indexOf("},", meio);
  expect(inicio).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(meio);
  return configTexto.slice(inicio, fim);
}

describe(".size-limit.cjs — o portão mede o que o servidor entrega", () => {
  it("as entradas de JS (cliente e painel) medem por arquivo e sem medida de tempo", () => {
    for (const ancora of ["cliente.map(", "painel.map("]) {
      const trechoJs = entrada(ancora);
      expect(trechoJs, ancora).toContain("webpack: false");
      // Sem medida de tempo: ela roda o bundle em Chrome headless (quebra em
      // runner sem Chrome) e não é o que o portão protege. Como o plugin de
      // tempo saiu das dependências (ele puxava o `extract-zip`, alertas
      // altos do Dependabot), a chave `running` nem existe mais aqui.
      expect(trechoJs, ancora).not.toContain("running:");
    }
  });

  it("o plugin de tempo e o preset big-lib não voltam às dependências", () => {
    const pacote = JSON.parse(readFileSync("package.json", "utf-8")) as {
      devDependencies: Record<string, string>;
    };
    expect(pacote.devDependencies).not.toHaveProperty("@size-limit/time");
    expect(pacote.devDependencies).not.toHaveProperty(
      "@size-limit/preset-big-lib",
    );
    // `webpack: false` só é aceito pelo size-limit com o plugin instalado.
    expect(pacote.devDependencies).toHaveProperty("@size-limit/webpack");
    expect(pacote.devDependencies).toHaveProperty("@size-limit/file");
  });

  it("a entrada de CSS continua medindo por arquivo com o teto de 100 kB", () => {
    const trechoCss = entrada("assets/*.css");
    expect(trechoCss).toContain('limit: "100 kB"');
    expect(trechoCss).toContain("webpack: false");
  });

  it("os tetos de JS são os fixados: cliente 775 kB, painel 692 kB", () => {
    // painel 688 -> 692 na 1.5.322 (fixture 688,23 kB, 233 B acima; regra do dono: o teto sobe).
    // cliente 770 -> 775 e painel 682 -> 688 na 1.5.313 (aumento antecipado; regra do dono: o teto sobe).
    // painel 668 -> 674 na 1.5.312 (o CI mediu 669,98 kB, 1,98 kB acima; regra do dono: o teto sobe).
    // painel 674 -> 682 ainda na 1.5.312 (o CI mediu 675,04 kB depois dos lotes 353-358).
    // cliente 759 -> 763 e painel 658 -> 662 na 1.5.290 (fixture 760,38 e 659,67 kB).
    // cliente 763 -> 766 na 1.5.294 (fixture 763,49 kB).
    // cliente 766 -> 770 na 1.5.298 (fixture 765,99 kB).
    // painel 662 -> 665 na 1.5.291 (fixture 662,15 kB).
    // painel 665 -> 668 na 1.5.296 (fixture 664,91 kB).
    // cliente 755 -> 759 e painel 654 -> 658 em 10/12/2026 (1.5.288; fixture local 756,82 e 655,15 kB; regra do dono: o teto sobe).
    // cliente 752 -> 755 em 10/12/2026 (1.5.286; CI mediu 752,24 kB; regra do dono: o teto sobe).
    // cliente 750 -> 752 em 09/12/2026 (lote F2; fixture local 750,17 kB contra 748,23 kB na base; regra do dono: o teto sobe).
    // cliente 696 -> 700 em 21/11/2026 (1.5.230; o CI mediu 697,13 kB, 1,13 kB acima; regra do dono: o teto sobe).
    // Se algum PR precisar mexer num teto, que seja explícito AQUI: mudar o
    // número quebra este teste de propósito. cliente 652 -> 656 e painel 530 -> 534 em 12/11/2026 (1.5.173; a base ficou sem folga e cada PR novo reprovava; regra do dono: o teto sobe).
    // Painel 538 -> 542 em 15/11/2026 (XLSX mínimo lazy, medido 539900 B; excedente 1900 B, dentro do único degrau de 4 kB autorizado no brief).
    // Painel 534 -> 538 em 13/11/2026 (1.5.181; mediu 534,003 kB no CI, 3 B acima; regra do dono: o teto sobe).
    // Painel 450 -> 455 em 15/10/2026
    // (lote da noite: 39 ajustes de tela juntos) e 455 -> 460 no mesmo dia
    // (integração dos lotes de banco 36 a 41, PR #885) e 460 -> 464,5 ao juntar
    // a base com o lote 4 (PR #883) e 464,5 -> 466 no lote R1 do reembolso e 466 -> 467 em 16/10/2026 e 467 -> 471 -> 472 em 17/10/2026 (ultima subida, redesenho do painel)
    // (chave anti-duplicação do lançamento financeiro, PR #981);
    // cliente 552 -> 556 em 21/10/2026 (cards compactos novos, aprovado pelo dono);
    // cliente 556 -> 560 em 22/10/2026 (redesenho da tela de produto, aprovado pelo dono);
    // painel 472 -> 476 em 22/10/2026 (telas pedidas do painel, lote 1.5.53, autorizado pelo dono);
    // cliente 560 -> 564 em 22/10/2026 (telas pedidas da 1.5.54: Finalizar, ofertas laterais, icones; regra do dono);
    // cliente 564 -> 568 em 23/10/2026 (1.5.55: medido 564,27 kB, nota da versao e ruido de hash; regra do dono);
    // cliente 568 -> 572 em 23/10/2026 (1.5.60: Perfil redesenhado e carrinho por variacao; regra do dono);
    // cliente 572 -> 576 em 23/10/2026 (1.5.62: sete telas no estilo Tinta; medido 572,28 kB; regra do dono);
    // painel 476 -> 480 em 24/10/2026 (1.5.65: folhas do Financeiro, Caixa na frente e barra do painel; medido 476,02 kB no CI do merge; regra do dono);
    // painel 480 -> 484 em 25/10/2026 (1.5.73: grade de variacoes explica cor e tamanho juntos; medido 480,36 kB; regra do dono);
    // cliente 576 -> 580 em 25/10/2026 (1.5.74: acessibilidade da loja; medido 576,02 kB; regra do dono);
    // painel 484 -> 488 em 26/10/2026 (1.5.79: categoria em galeria e correcoes da tela de produto; medido 484,02 kB; regra do dono);
    // cliente 580 -> 584 em 26/10/2026 (1.5.80: setas e icones certos; medido 580,05 kB no CI; regra do dono);
    // painel 488 -> 490 em 26/10/2026 (lote de correcoes do painel #1134 e tela de produto #1131; medido 488,31 kB; regra do dono);
    // cliente 594 -> 596 e painel 495 -> 496 em 28/10/2026 (1.5.96, Caça 13; medido 594,57 e 495,31 kB; regra do dono);
    // cliente 596 -> 598 em 30/10/2026 (1.5.102, vitrine no celular; medido 597,01 kB no CI; regra do dono);
    // cliente 598 -> 599 em 31/10/2026 (1.5.106, banner do topo sem esmaecer e painel que revalida; medido 598,06 kB; regra do dono);
    // cliente 599 -> 600 em 02/11/2026 (1.5.111, correcoes da caca e a nota da versao; medido 599,1 kB no CI; regra do dono);
    // cliente 600 -> 601 em 03/11/2026 (1.5.112, correcoes da segunda caca; medido 600,28 kB; regra do dono);
    // cliente 601 -> 602 em 03/11/2026 (1.5.113, correcoes do CEP, devolucoes, balcao e pedidos; medido 601,13 kB; regra do dono);
    // cliente 602 -> 603 em 04/11/2026 (1.5.116, correcoes da caca; medido 602,37 kB no CI; regra do dono);
    // cliente 603 -> 604 e painel 501 -> 502 em 04/11/2026 (1.5.117, correcoes da segunda caca; medido 602,92 e 500,96 kB no build local; regra do dono);
    // cliente 604 -> 605 em 04/11/2026 (1.5.118, favoritos, carrinho entre abas e conta; medido 603,8 kB no build local; regra do dono);
    // cliente 605 -> 606 em 04/11/2026 (1.5.120, enderecos, balcao, busca e frete gratis; medido 605,14 kB no build local; regra do dono);
    // cliente 606 -> 607 em 04/11/2026 (1.5.122, ordem fixa de tamanhos e cores; medido 606,27 kB no build local; regra do dono);
    // cliente 607 -> 608 em 05/11/2026 (1.5.125, estoque baixo abre Produtos filtrado; medido 607,06 kB no build local; regra do dono);
    // painel 502 -> 503 em 04/11/2026 (1.5.121, pedidos do painel; medido 502,11 kB no build local; regra do dono);
    // cliente 608 -> 609 em 05/11/2026 (1.5.130, resumo do catálogo lido por chave; medido 608,05 kB no build local; regra do dono);
    // painel 503 -> 504 em 05/11/2026 (1.5.130, colar valor, balcão e Pagar e receber; medido 502,99 kB no build local; regra do dono);
    // cliente 609 -> 610 e painel 504 -> 506 em 05/11/2026 (1.5.135, painel e vitrine não dizem "falta" quando a leitura da loja falha, aviso de anotação não salva e motivo do prazo de devolução; medidos 609,2 e 505,27 kB no build local; regra do dono);
    // cliente 610 -> 613 e painel 506 -> 507 em 06/11/2026 (1.5.136, lote de correções da caça 22; medidos 612,42 e 506,55 kB no build local; regra do dono);
    // cliente 613 -> 614 e painel 507 -> 509 em 06/11/2026 (1.5.137, lote de correções da caça 22; medidos 613,3 e 508,03 kB no build local; regra do dono);
    // cliente 614 -> 615 em 06/11/2026 (1.5.139; medido 614,21 kB no build local; regra do dono; painel segue 509);
    // cliente 615 -> 617 em 06/11/2026 (1.5.140; medido 616,35 kB no build local; regra do dono; painel segue 509);
    // cliente 617 -> 619 e painel 509 -> 511 em 06/11/2026 (1.5.141; medidos 617,94 e 509,17 kB no build local; regra do dono);
    // cliente 619 -> 622 em 06/11/2026 (1.5.143; medido 620,64 kB no build local; regra do dono; painel segue 511, medido 510,35);
    // cliente 680 -> 684 em 17/11/2026 (1.5.204; o pageshow do Google e o Sair mediram 680,21 kB, 206 B acima; regra do dono: o teto sobe, 4 kB de uma vez);
    // cliente 676 -> 680 em 15/11/2026 (redesenho de PC, 28 pecas; mediu 675,55 kB, 449 B abaixo de 676; regra do dono: o teto sobe, 4 kB de uma vez);
    // cliente 672 -> 676 em 15/11/2026 (casca de PC da loja; mediu 672,52 kB, 520 B acima; regra do dono: o teto sobe, 4 kB de uma vez);
    // cliente 668 -> 672 em 14/11/2026 (login com Google; o build mediu 668,69 kB, acima do teto; regra do dono: o teto sobe, 4 kB de uma vez);
    // cliente 664 -> 668 em 13/11/2026 (1.5.180; a release mediu 664,10 kB no CI, 100 B acima; regra do dono: o teto sobe);
    // cliente 660 -> 664 em 13/11/2026 (1.5.178; o PR de produtos mediu 660,14 kB no CI, 139 B acima; regra do dono: o teto sobe);
    // cliente 656 -> 660 em 12/11/2026 (1.5.174; a margem do build era 0,04 kB; regra do dono: o teto sobe);
    // ver comentário no `.size-limit.cjs`.
    // cliente 622 -> 625 e painel 511 -> 513 em 06/11/2026 (1.5.144; medidos 623,12 e 511,45 kB no build local; regra do dono);
    // cliente 625 -> 628 em 06/11/2026 (1.5.146; medido 626,36 kB no build local; regra do dono; painel segue 513, medido 512,66);
    // cliente 628 -> 631 e painel 513 -> 515 em 06/11/2026 (1.5.147; medidos 628,71 e 513,51 kB no build local; regra do dono);
    // cliente 633 -> 635 e painel 518 -> 519 em 07/11/2026 (1.5.151; medidos 632,65 e 517,80 kB no build local; regra do dono);
    // cliente 631 -> 633 em 07/11/2026 (1.5.150; o commit de juncao mediu 631,07 kB; regra do dono);
    // painel 515 -> 518 em 06/11/2026 (1.5.148; medido 515,05 kB no build local; cliente segue 631, medido 629,18; regra do dono);
    // cliente 635 -> 638 e painel 519 -> 522 em 07/11/2026 (1.5.153; medidos 636,67 e 520,37 kB no build local; regra do dono);
    // cliente 643 -> 646 e painel 526 -> 530 em 08/11/2026 (1.5.158; o PR mediu 643,26 kB no CI e o painel 525,62 kB; regra do dono);
    // cliente 648 -> 652 em 10/11/2026 (1.5.165; o CI mediu 648,07 kB num PR so de teste, base ja no teto e ruido entre builds; regra do dono: o teto sobe, 4 kB de uma vez);
    // cliente 647 -> 648 em 10/11/2026 (evento de cancelamento durante a leitura de pedidos; o PR mediu 647,01 kB no CI, 10 B acima; regra do dono: o teto sobe);
    // cliente 646 -> 647 em 09/11/2026 (aviso honesto do reenvio de comprovante; o PR passou 122 B de 646 kB no CI; regra do dono: o teto sobe);
    // cliente 641 -> 643 e painel 522 -> 526 em 07/11/2026 (1.5.156; medidos 642,05 e 524,49 kB no build local; regra do dono);
    // cliente 639 -> 641 em 07/11/2026 (1.5.155; medido 639,61 kB no build local; regra do dono; painel segue 522, medido 520,70);
    // cliente 638 -> 639 em 07/11/2026 (1.5.154; medido 638,01 kB no build local; regra do dono; painel segue 522, medido 520,28);
    // cliente 684 -> 685 em 17/11/2026 (1.5.208; medido 684,36 kB no build local, 355 B acima; regra do dono: o teto sobe);
    // cliente 685 -> 686 em 19/11/2026 (1.5.220; medido 685,15 kB no CI, 149 B acima; regra do dono: o teto sobe);
    // cliente 686 -> 688 em 20/11/2026 (1.5.221; medido 686,83 kB no CI, 834 B acima; regra do dono: o teto sobe);
    // cliente 688 -> 690 em 20/11/2026 (1.5.222; medido 687,38 kB no build local; regra do dono: o teto sobe);
    // cliente 690 -> 693 em 20/11/2026 (1.5.225; medido 690,84 kB no build local, 839 B acima; regra do dono: o teto sobe);
    // cliente 693 -> 696 em 20/11/2026 (1.5.229; o CI mediu 693,64 kB, 641 B acima do teto; regra do dono: o teto sobe);
    // cliente 700 -> 704 em 24/11/2026 (1.5.232; medido 701,09 kB no build local, 1,09 kB acima; regra do dono: o teto sobe);
    // cliente 704 -> 708 em 27/11/2026 (1.5.244; o CI mediu 704,08 kB com o aviso de status da fila sem internet;
    // regra do dono: o teto sobe, nada trocado por algo mais arriscado);
    // cliente 708 -> 711 em 27/11/2026 (1.5.246; o CI mediu 708,14 kB, 142 B acima, com os avisos do vale-troca, da devolucao
    // e do pedido guardado sem internet; regra do dono: o teto sobe, nada trocado por algo mais arriscado);
    // cliente 716 -> 720 em 28/11/2026 (PR #2078 mediu 716,13 kB no CI; regra do dono: o teto sobe);
    // cliente 720 -> 708 em 28/11/2026 (lote-562: as notas das versoes sairam do boot; mediu 700,76 kB; o teto desce para travar o ganho);
    // cliente 708 -> 714 em 29/11/2026 (trem da 1.5.249: o PR #2153 sozinho mediu 708,81 kB; regra do dono: o teto sobe);
    // cliente 714 -> 715 em 29/11/2026 (trem-252, PR #2240: o CI mediu 16 B acima de 714 kB; regra do dono: o teto sobe);
    // cliente 714 -> 715 no PR #2238 (recibo no checkout; 714,37 kB no CI).
    // cliente 715 -> 716 em 29/11/2026 (trem-253: #2238 sobre o trem-252; o CI mediu 714,84 kB e 716 ficou como folga; regra do dono: o teto sobe);
    // cliente 716 -> 717 em 30/11/2026 (trem-258, PR #2326: o CI mediu 716,05 kB com #2308, #2320, #2324 e #2323; regra do dono: o teto sobe);
    // cliente 716 -> 717 tambem pedido pelo lote-787 (PR #2327, no trem-259 junto com o trem-258: o CI do lote mediu 716,04 kB; nenhum codigo da vitrine mudou, o import do atalho de Pedidos na tela Avisos reagrupou os pedacos; regra do dono: o teto sobe);
    // cliente 717 -> 718 em 01/12/2026 (trem-259 sobre a 1.5.257; build local do trem mediu 716,95 kB, 50 B de folga, menos que o ruido maquina/CI; regra do dono: o teto sobe);
    // cliente 719 -> 720 em 02/12/2026 (trem 1 mediu 718,72 kB, folga de 0,28 kB, menor que o ruido de hash dos chunks; regra do dono: o teto sobe);
    // cliente 720 -> 721 em 02/12/2026 (#2398, vitrine avisa quando mostra so parte da loja; build local sobre trem 1 + #2441 + #2442 mediu 720,4 kB, painel 639,38 kB; 0,6 kB de folga; regra do dono: o teto sobe);
    // cliente 721 -> 722 em 02/12/2026 (trem 5, #2398 + canais realtime que nao ficam surdos; build local mediu 721,06 kB, 58 B acima de 721 kB, painel 639,24 kB; 0,94 kB de folga; regra do dono: o teto sobe);
    // cliente 722 -> 724 em 03/12/2026 (trem 8, blindagens de navegacao, produto, perfil e perguntas; build local mediu 722,68 kB, 679 B acima de 722 kB, painel 640,5 kB; ~1,32 kB de folga; regra do dono: o teto sobe);
    // cliente 724 -> 726 em 03/12/2026 (Trem Front Hardening sobre app-major-upgrade-wmc8x2; build local mediu 724,05 kB, 47 B acima de 724 kB, painel 640,81 kB; ~1,95 kB de folga; regra do dono: o teto sobe);
    // cliente 726 -> 728 em 03/12/2026 (trem 9 + escala 300, 14 pecas combinadas com #2452; build local mediu 725,78 kB, 0,22 kB abaixo de 726 kB, Math.ceil(725,78) + 2 = 728 kB; regra do dono: o teto sobe);
    // cliente 728 -> 730 em 03/12/2026 (trem 11 combinado com trem 10 #2456 na base 62d24315; antes 726,03 kB, combinado 726,82 kB no build local fixture, so 1,18 kB abaixo de 728 kB; novo teto 730 kB deixa 3,18 kB de margem para o Linux CI; regra do dono: o teto sobe);
    // cliente 730 -> 734 em 03/12/2026 (trem 16 sobre cc3adfd9c: T28-A, T29-A, T29-B, T34-A, T35-B, T40-A na vitrine; base pos-trem 14/15 ~729,1 kB, trem 16 mediu 730,59 kB no fixture local, +587 B acima de 730 kB; novo teto 734 kB deixa 3,41 kB de folga para ruido de brotli/hash no Linux CI e nota da 1.5.264; regra do dono: o teto sobe);
    // 1.5.266: o redesign mediu 735,94 kB no fixture local; teto de 739 kB.
    // PR #2152 atualizado com a base: 740,89 kB; teto de 743 kB com 2,11 kB de margem.
    // 09/12/2026 (digital/rosto, front adormecido): CI mediu 748,28 kB; teto de 750 kB com 1,72 kB de margem.
    expect(entrada("cliente.map(")).toContain('limit: "775 kB"');
    // painel 542 -> 546 em 15/11/2026 (1.5.192; medido 542,08 kB no build local, 84 B acima do teto; regra do dono: o teto sobe);
    // painel 546 -> 550 em 18/11/2026 (1.5.209; medido 546,09 kB no build local, 87 B acima do teto; regra do dono: o teto sobe);
    // painel 550 -> 554 em 20/11/2026 (1.5.228; medido 550,27 kB no build local, 274 B acima do teto; regra do dono: o teto sobe);
    // painel 554 -> 558 em 21/11/2026 (1.5.230; medido 554,15 kB no CI, 153 B acima do teto; regra do dono: o teto sobe);
    // painel 558 -> 562 em 24/11/2026 (1.5.232; medido 558,7 kB no build local, 700 B acima do teto; regra do dono: o teto sobe);
    // painel 562 -> 578 em 25/11/2026 (Gestão Fiscal, aba Impostos: módulo novo inteiro; o painel mediu 575 kB no build local, 13 kB acima do teto; a aba carrega só quando aberta e nada de src/lib/fiscal entra na vitrine; regra do dono: o teto sobe);
    // painel 578 -> 586 em 25/11/2026 (Central de Fornecedores, etapa E1: tela nova inteira; o painel mediu 583,53 kB no build local, 5,53 kB acima do teto, contra 576,47 kB da base; a tela carrega só quando aberta; a vitrine foi de 698,79 para 699,35 kB e o teto dela não mexeu; regra do dono: o teto sobe);
    // painel 586 -> 592 em 27/11/2026 (lista premium do painel, aprovada pelo dono em 26/11: o <select> nativo de 8 telas virou a lista de escolha; o painel mediu 590,45 kB no build local contra 585,25 kB da base; regra do dono: o teto sobe);
    // painel 592 -> 596 em 27/11/2026 (pedidos do painel só com teclado e leitor de tela, PR #2011: o painel mediu 592,23 kB no CI; degrau de 4 kB; regra do dono: o teto sobe);
    // painel 596 -> 600 em 27/11/2026 (peça que volta sem tamanho, PR #2028: o painel mediu 596,01 kB no CI; degrau de 4 kB; regra do dono: o teto sobe);
    // painel 600 -> 604 em 28/11/2026 (PR #2078 mediu 600,28 kB no CI; degrau de 4 kB; regra do dono: o teto sobe);
    // painel 604 -> 620 em 28/11/2026 (lote-562: o texto das notas foi da vitrine para o painel; mediu 616,68 kB; regra do dono: o teto sobe);
    // painel 620 -> 624 em 28/11/2026 (PR #2128; mediu 620,38 kB no CI; regra do dono: o teto sobe);
    // painel 624 -> 628 em 28/11/2026 (PR #2146, planilha de clientes; mediu 624,56 kB no CI; regra do dono: o teto sobe);
    // painel 628 -> 632 em 29/11/2026 (trem-256, PR #2296; mediu 631,1 kB no CI so pela soma de componentes aprovados; regra do dono: o teto sobe);
    // painel 632 -> 633 em 29/11/2026 (versao 1.5.255; mediu 78 B acima so pela nota da lojista e a versao, folga de 280 B deixada pelo #2295; regra do dono: o teto sobe);
    // painel 633 -> 634 em 30/11/2026 (versao 1.5.256; mediu 17 B acima so pela nota da lojista e a versao, folga de 0,23 kB deixada pelo #2310; regra do dono: o teto sobe);
    // painel 634 -> 635 no lote-798 (CRM deixado aberto; mediu 633,998 kB local);
    // painel 635 -> 638 em 01/12/2026 (trem-259 sobre a 1.5.257; build local do trem mediu 637,23 kB so pela soma de componentes aprovados; regra do dono: o teto sobe);
    // painel 638 -> 640 em 02/12/2026 (base medida em 638,08 kB no CI, 84 B acima; regra do dono: o teto sobe);
    // painel 640 -> 641 em 02/12/2026 (trem 6: travas de concorrencia, rollback e fail-closed em 12 arquivos do painel nas pecas 1, 5 e 6; build local mediu 640,1 kB, 103 B acima de 640 kB; vitrine segue 722 kB; regra do dono: o teto sobe);
    // painel 641 -> 644 em 03/12/2026 (trem 9 + escala 300, 14 pecas combinadas com #2452; build local antes mediu 642 kB e combinado mediu 642,22 kB, 1,22 kB acima de 641 kB; 1,78 kB de margem para hash/brotli no Linux CI; regra do dono: o teto sobe);
    // painel 644 -> 647 em 03/12/2026 (trem 11 combinado com trem 10 #2456 na base 62d24315; antes 643,37 kB, combinado 643,73 kB no build local fixture, so 0,27 kB abaixo de 644 kB; novo teto 647 kB deixa 3,27 kB de margem para o Linux CI; regra do dono: o teto sobe);
    // painel 647 -> 650 em 03/12/2026 (trem 13 combinado com #2187 e trem 12 #2459 na base 12e8b0da; antes 644,7 kB, pos-merge 646,69 kB no build local fixture, so 0,31 kB abaixo de 647 kB; vitrine em 728,37 kB segue em 730 kB; novo teto 650 kB deixa 3,31 kB de margem para o Linux CI; regra do dono: o teto sobe);
    // painel 650 -> 654 em 03/12/2026 (trem 16 sobre cc3adfd9c: T33-A fatiamento de push + T38-Front-A PDV; base pos-trem 14/15 ~649,6 kB, trem 16 mediu 650,5 kB no fixture local, +505 B acima de 650 kB; novo teto 654 kB deixa 3,5 kB de folga para ruido de brotli/hash no Linux CI e nota da 1.5.264; regra do dono: o teto sobe);
    expect(entrada("painel.map(")).toContain('limit: "692 kB"');
    expect(configTexto).not.toContain('limit: "800 kB"');
  });
});
