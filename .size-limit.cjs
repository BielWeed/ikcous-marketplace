const fs = require("node:fs");
const path = require("node:path");
const {
  validarClassificacaoContraDisco,
} = require("./scripts/validarPortaoDeTamanho.cjs");

const mode = process.env.IKCOUS_IDENTITY_MODE ?? "database";
if (!["database", "fixture"].includes(mode)) throw new Error("IDENTITY_MODE");
const output = mode === "fixture" ? "dist-test" : "dist";
// Measure only a completed delivery of the explicitly selected source.
const version = JSON.parse(
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Output comes only from the closed database/fixture mode selection above.
  fs.readFileSync(path.join(__dirname, output, "version.json"), "utf8"),
);
if (version.source !== mode || version.promotable !== (mode === "database"))
  throw new Error("IDENTITY_OUTPUT: fonte do artefato diverge do modo");

const ARQUIVO_DO_LEITOR_ZXING = /^leitor-zxing-.*\.js$/;

// Portão de tamanho DIVIDIDO (decisão do dono Gabriel, 26/09/2026, respondendo
// "o portão de tamanho soma TODO o JS… como resolver?"): a soma única estourava
// porque JS só do painel (Financeiro, CRM, Devoluções — PR #666) entrava na
// MESMA conta do que qualquer visitante baixa. `scripts/portaoDividido.ts`
// classifica os chunks a partir do grafo REAL do Rollup (`generateBundle`,
// nunca por nome de arquivo) e grava `${output}` fora da entrega; aqui a
// leitura é FAIL-CLOSED: falta o arquivo, versão de esquema errada, ou o
// conjunto de `assets/*.js` do disco (sem o leitor zxing) diferente da união
// cliente∪painel — qualquer um desses aborta `npm run size` em vez de deixar
// um chunk sem contar em teto nenhum.
const classificacaoPath = path.join(
  __dirname,
  ".portao-tamanho",
  `${output}.json`,
);
let classificacaoBruta;
try {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fechado: raiz + ".portao-tamanho" + saída "dist"/"dist-test" validada acima.
  classificacaoBruta = fs.readFileSync(classificacaoPath, "utf8");
} catch (error) {
  throw new Error(
    `PORTAO_TAMANHO: ${classificacaoPath} ausente — rode \`npm run build\` (o plugin portaoDividido grava esse arquivo em generateBundle) antes de \`npm run size\`. Causa original: ${error.message}`,
  );
}
const classificacao = JSON.parse(classificacaoBruta);

const assetsDir = path.join(__dirname, output, "assets");
// eslint-disable-next-line security/detect-non-literal-fs-filename -- Mesmo caminho fechado acima, só descendo para o subdiretório fixo "assets".
const arquivosJs = fs
  .readdirSync(assetsDir)
  .filter((nome) => nome.endsWith(".js") && !ARQUIVO_DO_LEITOR_ZXING.test(nome))
  .map((nome) => `assets/${nome}`);

const { cliente, painel } = validarClassificacaoContraDisco(
  classificacao,
  arquivosJs,
);

module.exports = [
  {
    // Teto do que QUALQUER visitante da loja pode baixar — nunca inclui o
    // que só existe atrás do `is_admin` do servidor (ver
    // `scripts/portaoDividido.ts`). Decisão do dono (26/09/2026, "Painel 450
    // · cliente 550"): antes desta divisão o teto único de 800 kB (D8) somava
    // cliente e painel; medido o cliente sozinho (474,97 kB no fixture de
    // 26/09), o teto cai para 550 kB — folga de ~75 kB, para que um aumento
    // real na vitrine reprove em vez de sumir numa margem de 325 kB.
    //
    // size-limit-16 (A12.2, preservado): `webpack: false` é o que faz o
    // checker somar a compressão brotli de CADA arquivo casado — que é o
    // que o CDN entrega (respostas independentes, dicionários próprios).
    // Sem ele, o preset big-lib jogava os chunks num projeto webpack vazio,
    // re-minificava e comprimia UMA vez, criando folga que não existe na
    // entrega real.
    path: cliente.map((arquivo) => `${output}/${arquivo}`),
    // PROPOSTA 16/10/2026 (aguarda o dono): 550 -> 552 kB. Medido no CI: a base
    // chegou a 549,96 kB (folga de 40 B) e o mesmo código mede 549,96 a 550,24
    // conforme o build — os hashes dos chunks entram no pacote de entrada e não
    // comprimem. Com folga menor que esse ruído, o portão vira loteria: um PR só
    // do painel reprovou "Build e tamanho" por 239 B no teto do cliente.
    // 21/10/2026 (aprovado pelo dono no chat): 552 -> 556 kB para acomodar o
    // redesenho dos cards compactos de frete grátis (anel de progresso) e de
    // Ofertas Imperdíveis. O card de frete sozinho mediu +99 B sobre a base.
    // 22/10/2026 (aprovado pelo dono no chat; regra dele: nunca trocar o teto
    // por código arriscado): 556 -> 560 kB para acomodar o redesenho da tela de
    // produto (fileiras de variação e folha de opções) junto da barra única da
    // Home. Medido no lote: 556,27 kB, ou seja, 270 B acima do teto anterior.
    // 22/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 560 -> 564 kB para acomodar as telas pedidas da 1.5.54 (Finalizar com resumos
    // compactos, ofertas no layout lateral e icones de categoria). Medido na
    // integracao: 563,72 kB, 3,72 kB acima do teto anterior.
    // 23/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 564 -> 568 kB na 1.5.55. Medido: 564,27 kB, 274 B acima do teto. Nenhum codigo
    // da loja mudou neste lote (so painel); o acrescimo vem da nota da versao, que
    // vai no pacote da loja, e do ruido de hash dos chunks (folga de ~40 B nao basta).
    // 23/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 568 -> 572 kB na 1.5.60 (Perfil redesenhado e carrinho com estoque da variacao;
    // medido na integracao antes de subir: ver o PR do lote). Folga de ~40 B nao basta.
    // 23/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 572 -> 576 kB na 1.5.62 (sete telas no estilo Tinta: endereco, conta, privacidade,
    // sobre a loja, notificacoes e o seletor de variantes). Medido na integracao:
    // 572,28 kB, 284 B acima do teto anterior; o painel ficou em 473,01 kB (cabe em 476).
    // 25/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 576 -> 580 kB na 1.5.74 (acessibilidade da loja: rotulos, avisos falados, alvos
    // de toque e o CEP do convidado). Medido 576,02 kB: 20 B acima do teto anterior.
    // 26/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 580 -> 584 kB na 1.5.80 (setas e icones certos em varias telas da loja). Medido no CI
    // 580,05 kB: 46 B acima do teto anterior; na maquina deu 579,63 kB (ruido de hash).
    // 26/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 584 -> 588 kB para os lotes 201-205 da Caca 7 (vitrine: selos, pontos das ofertas,
    // dialogos e avisos da cliente). Medido no CI com o merge: 584,01 kB (lote do painel
    // sozinho) e 584,28 kB (lote da vitrine sozinho); juntos passam de 584 kB.
    // 26/10/2026 (mesma regra): 588 -> 592 kB para os lotes 216-222 da Caca 9 (Voltar que
    // fecha so a folha, aviso inteiro no celular, lista de produtos, painel de frete e
    // vitrine). Medido no CI: o lote 222 sozinho deu 588,02 kB (21 B acima do teto); os
    // lotes 217, 219, 220 e 222 somam ~1,3 kB sobre a base de 586,82 kB. Nenhum codigo foi
    // trocado por algo mais arriscado para caber.
    // 27/10/2026 (mesma regra): 592 -> 593 kB na 1.5.92 (guarda do boot sem ficha, carrinho que
    // nao gira a chave do pedido, marca de uma loja nao aparecendo em outra e dinheiro no
    // formato brasileiro). Base 591,35 kB; os quatro lotes somam +0,84 kB e medem 592,19 kB
    // (191 B acima do teto). O painel ficou em 493,61 kB e nao muda de teto.
    // 28/10/2026 (mesma regra): 593 -> 594 kB na 1.5.93 (fotos pequenas nas telas de
    // compra, pedido que sobrevive a reabrir o app, catalogo baixado uma vez). Base
    // 592,19 kB; os quatro lotes somam +1,09 kB e medem 593,28 kB (285 B acima do teto).
    // 28/10/2026 (mesma regra): 594 -> 596 kB na 1.5.96 (Caca 13: avisos quando a leitura ou a
    // rede falha em vez de tela que mente, dinheiro com ponto de milhar, rolagem ao Catalogo).
    // Base 593,55 kB; os seis lotes somam +1,02 kB e medem 594,57 kB (569 B acima do teto).
    // 30/10/2026 (mesma regra): 596 -> 598 kB na 1.5.102 (vitrine no celular: banner sem corte,
    // erro do checkout so depois de sair do campo, frete gratis tambem no carrinho). Base 595,32
    // kB; os tres itens somam +1,69 kB e medem 597,01 kB no CI (1 kB acima do teto).
    // 31/10/2026 (mesma regra): 598 -> 599 kB na 1.5.106 (banner do topo sem o esmaecer de
    // 300 ms; painel de banners revalida a lista completa a cada abertura). Base 597,84 kB
    // (1.5.105); os dois itens somam +0,22 kB e medem 598,06 kB (64 B acima do teto).
    // 02/11/2026 (mesma regra): 599 -> 600 kB na 1.5.111 (correcoes da caca de bugs e a nota da
    // versao, que vai dentro do pacote). Base 598,99 kB; medem 599,1 kB no CI (103 B acima do teto).
    // 03/11/2026 (mesma regra): 600 -> 601 kB na 1.5.112 (correcoes da segunda caca: frete, push,
    // volta depois do login, etiqueta de devolucao). Base 598,99 kB (1.5.111, medida no CI);
    // medem 600,28 kB (284 B acima do teto).
    // 03/11/2026 (mesma regra): 601 -> 602 kB na 1.5.113 (correcoes do CEP, das devolucoes, do
    // balcao e do historico de pedidos). Base 600,28 kB (1.5.112); medem 601,13 kB (126 B acima do teto).
    // 04/11/2026 (mesma regra): 602 -> 603 kB na 1.5.116 (correcoes da caca: busca da Home, estoque
    // da pagina do produto, textos do pagamento e a nota da versao). Base 601,13 kB (1.5.113);
    // medem 602,37 kB no CI (370 B acima do teto).
    // 04/11/2026 (mesma regra): 603 -> 604 kB na 1.5.117 (correcoes da segunda caca do dia: pedido
    // cancelado e devolvido, recibo do balcao, numeros do Inicio). Base 602,37 kB (CI da 1.5.116);
    // medem 602,92 kB no build local, rente ao teto. Nenhum codigo foi trocado por algo mais arriscado.
    // 04/11/2026 (mesma regra): 604 -> 605 kB na 1.5.118 (favoritos que avisam, carrinho entre abas,
    // foto da conta pelo teclado, compartilhar igual a previa). Base 602,87 kB (CI da 1.5.117); medem
    // 603,8 kB no build local, rente ao teto. A funcao de compartilhar foi para um modulo pequeno
    // para a vitrine nao carregar os modelos do painel (isso custava 2,3 kB). Nada trocado por algo arriscado.
    // 04/11/2026 (mesma regra): 605 -> 606 kB na 1.5.120 (limites de tamanho do endereco, avisos do balcao,
    // favoritos e busca mais certos, frete gratis honesto). Medem 605,14 kB no build local, 137 B acima do teto.
    // Nada foi trocado por algo mais arriscado.
    // 04/11/2026 (mesma regra): 606 -> 607 kB na 1.5.122 (ordem fixa dos tamanhos e cores, que fica no pacote da
    // loja). Mede 606,27 kB no build local, 267 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 05/11/2026 (mesma regra): 607 -> 608 kB na 1.5.125 (cartao de estoque baixo abre Produtos ja filtrado e aviso
    // da avaliacao respondida). Mede 607,06 kB no build local, 62 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 05/11/2026 (mesma regra): 608 -> 609 kB na 1.5.130 (conferencia do catalogo le o resumo por chave, em paginas,
    // para a loja com mais de 1.000 produtos nao perder produto; recusa de foto da devolucao na escolha). Mede 608,05 kB
    // no build local, 50 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 05/11/2026 (mesma regra): 609 -> 610 kB na 1.5.135 (painel e vitrine nao dizem "falta" quando a leitura da
    // loja falha, aviso de anotacao nao salva no pedido, motivo certo do prazo de devolucao, titulo do Markdown).
    // Mede 609,2 kB no build local, 203 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 610 -> 613 kB na 1.5.136 (pedido do cliente na aba certa, foto da cor no carrinho,
    // categorias e Catalogo em ordem estavel, avisos do painel e do sino, nome da loja e inicial com emoji).
    // Mede 612,42 kB no build local, 2,42 kB acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 613 -> 614 kB na 1.5.137 (favoritos que atualizam e avisam, erros do balcao em
    // portugues, estoque na primeira variacao, financeiro, banners). Mede 613,3 kB no build local, 298 B acima do teto.
    // Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 614 -> 615 kB na 1.5.139 (vitrine que nao perde produto, cupom, exportacao lenta,
    // PIX apos espera longa). Mede 614,21 kB no build local, 211 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 615 -> 617 kB na 1.5.140 (busca com plural irregular, fotos da galeria, cupom digitado,
    // pedido na ficha, textos). Mede 616,35 kB no build local, 1,35 kB acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 617 -> 619 kB na 1.5.141 (rastreio e cancelamento, login e recuperacao de senha, avaliacoes,
    // mapa sem internet e politicas no Perfil). Medem 617,94 kB no build local, 940 B acima do teto. Nada foi trocado
    // por algo mais arriscado.
    // 06/11/2026 (mesma regra): 619 -> 622 kB na 1.5.143 (lote de 8 correcoes de caca somado a 1.5.142, que nao foi ao ar).
    // Mede 620,64 kB no build local (a base 1.5.142 media 618,39), 1,64 kB acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 622 -> 625 kB na 1.5.144 (lote de 16 correcoes de caca: leitor, carrinho, devolucao, datas,
    // rede lenta). Mede 623,12 kB no build local, 1,12 kB acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 625 -> 628 kB na 1.5.146 (acessibilidade do app, foto de reserva local, prazo de entrar e de endereco; mediu 626,36 kB; regra do dono).
    // 06/11/2026 (mesma regra): 628 -> 631 kB na 1.5.147 (lote de 8 correcoes: enderecos, voltar, carrinho, rascunho de banner, falha de pedaco da tela; mediu 628,71 kB). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 07/11/2026 (mesma regra): 631 -> 633 kB na 1.5.150 (lote de 9 correcoes: avisos do lojista, balcao, banners, sino; o commit de juncao mediu 631,07 kB). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 07/11/2026 (mesma regra): 633 -> 635 kB na 1.5.151 (lote de 10 correcoes da caca 27: busca, favoritos, checkout, painel; mediu 632,65 kB local, folga de 0,35 kB cobria pouco o ruido entre maquina e CI). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 07/11/2026 (mesma regra): 635 -> 638 kB na 1.5.153 (3 partes de lotes de prazo de rede, devolucao, cupons, comprovante e foco do painel; mediu 636,67 kB local). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 07/11/2026 (1.5.156): 641 -> 643 kB (avisos que abrem o pedido, prazos honestos, favoritos, avaliacoes, preco parcial e banners; mediu 642,05 kB local). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 07/11/2026 (1.5.155): 639 -> 641 kB (perfil e conta, galeria do produto sem foto, envio de fotos e equipe do painel; mediu 639,61 kB local). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 07/11/2026 (1.5.154): 638 -> 639 kB (busca por cor e tamanho, carrinho que relê preço e estoque, avisos e endereços com prazo; mediu 638,01 kB local). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 08/11/2026 (1.5.158): 643 -> 646 kB (aviso de pedido novo que nao recarrega o app, vitrine por opcao, carrinho, entrar e perfil; o PR mediu 643,26 kB no CI, 263 B acima). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 08/11/2026 (1.5.160): 646 -> 647 kB (aviso honesto do reenvio de comprovante da ficha do pedido; o PR mediu 122 B acima de 646 kB no CI). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 10/11/2026 (1.5.162): 647 -> 648 kB (evento de cancelamento durante a leitura da lista de pedidos; o PR mediu 647,01 kB no CI, 10 B acima de 647 kB). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 10/11/2026 (1.5.165): 648 -> 652 kB (o CI mediu 648,07 kB num PR que so adiciona teste Deno, sem mudar o front: a base ja estava no teto e o ruido entre builds, de poucas dezenas de bytes, derrubava qualquer PR; subo 4 kB para acabar com a troca de 1 em 1). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 12/11/2026 (1.5.173): 652 -> 656 kB (textos do checkout, fotos quebradas, avisos de numeracao e telas pequenas: os PRs do dia somaram ~650 kB e deixaram a base com 0,1 kB de folga, entao cada PR novo reprovava; subo 4 kB, o mesmo passo de 10/11, para acabar com a troca de 1 em 1). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 12/11/2026 (1.5.174): 656 -> 660 kB (a base fechou em 655,96 kB, ~0,04 kB de folga, e cada PR novo voltaria a reprovar; subo 4 kB, o mesmo passo do 1.5.173). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 13/11/2026 (1.5.178): 660 -> 664 kB (o PR de produtos mediu 660,14 kB no CI, 139 B acima de 660 kB, e a base ja fechava colada no teto; subo 4 kB, o mesmo passo de 12/11). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 13/11/2026 (1.5.180): 664 -> 668 kB (a release mediu 664,10 kB no CI, 100 B acima de 664 kB: a nota da versao e as correcoes do lote somaram o que restava da folga; subo 4 kB, o mesmo passo da 1.5.178). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 15/11/2026 (login com Google): 668 -> 672 kB (o botao Google, a sonda, a volta do OAuth e o aviso de WhatsApp mediram 668,47 kB, 471 B acima de 668 kB; subo 4 kB, o mesmo passo da 1.5.180). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 15/11/2026 (casca de PC da loja): 672 -> 676 kB (o cabecalho de computador, a pagina centralizada e o alvo do carrinho mediram 672,52 kB, 520 B acima de 672 kB; subo 4 kB, o mesmo passo do login com Google). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 15/11/2026 (redesenho de PC: 28 pecas, do cabecalho aos paineis): 676 -> 680 kB (o build de computador mediu 675,55 kB, so 449 B abaixo de 676 kB, e as proximas pecas de computador reprovariam; subo 4 kB, o mesmo passo da casca de PC). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 17/11/2026 (1.5.204): 680 -> 684 kB (o pageshow do Google e o Sair apagando o rascunho mediram 680,21 kB, 206 B acima de 680 kB; subo 4 kB, o mesmo passo de 15/11). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 17/11/2026 (1.5.208): 684 -> 685 kB (as correcoes da versao mediram 684,36 kB no build local, 355 B acima de 684 kB; subo 1 kB, que deixa ~0,64 kB de folga). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 19/11/2026 (1.5.220): 685 -> 686 kB (a release mediu 685,15 kB no CI, 149 B acima de 685 kB). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 20/11/2026 (1.5.222): 688 -> 690 kB (o lote mediu 687,38 kB no build local, 620 B de folga; subo 2 kB para ficar acima do ruido de hash dos chunks). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 20/11/2026 (1.5.221): 686 -> 688 kB (o lote mediu 686,83 kB no CI, 834 B acima de 686 kB; subo 2 kB para ficar com folga acima do ruido de hash dos chunks). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 20/11/2026 (1.5.225): 690 -> 693 kB (o lote mediu 690,84 kB no build local, 839 B acima de 690 kB; subo 3 kB para ficar com folga acima do ruido de hash dos chunks). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 20/11/2026 (1.5.229): 693 -> 696 kB (o lote mediu 693,64 kB no CI, 641 B acima de 693 kB; subo 3 kB para ficar com folga acima do ruido de hash dos chunks). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 21/11/2026 (1.5.230): 696 -> 700 kB (o CI mediu 697,13 kB, 1,13 kB acima de 696 kB, depois das frases novas da nota e dos avisos de texto). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 24/11/2026 (1.5.232): 700 -> 704 kB (o build medi 701,09 kB, 1,09 kB acima de 700 kB, depois de folhas que arrastam, busca do topo e textos novos). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 27/11/2026 (1.5.244): 704 -> 708 kB (o CI mediu 704,08 kB, 76 B acima de 704 kB, com o aviso de status que sai quando a fila sem internet grava; vem mais tela na fila: total na entrega e consulta sem conta). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 27/11/2026 (1.5.246): 708 -> 711 kB (o CI mediu 708,14 kB, 142 B acima de 708 kB, com os avisos do vale-troca, da devolucao e do pedido guardado sem internet; subo 3 kB para a folga do ruido de hash dos chunks). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 28/11/2026 (1.5.246): 711 -> 716 kB (o CI mediu 713,59 kB, 2,59 kB acima de 711 kB, com o aviso do pedido aguardando pagamento no Inicio e no carrinho vazio, que so baixa para quem tem conta). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 28/11/2026 (1.5.247): 716 -> 720 kB (o CI do PR #2078 mediu 716,13 kB, 125 B acima de 716 kB, com o aviso do pedido novo fora das datas filtradas e o cartao com a janela aberta). Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 28/11/2026 (notas das versoes fora do js de abertura, lote-562): 720 -> 708 kB. O texto das
    // novidades saiu do boot da vitrine: mediu 700,76 kB no build local (era 715,80). O teto DESCE
    // para travar o ganho; 708 deixa ~7 kB de folga para os lotes em voo.
    // 29/11/2026 (trem da 1.5.249, PR #2188): 708 -> 714 kB (o CI do PR #2153 sozinho mediu 708,81 kB,
    // 808 B acima de 708 kB; o trem junta 18 PRs de avisos e telas). Regra do dono: o teto sobe, nada
    // foi trocado por algo mais arriscado.
    // 29/11/2026 (trem-252, PR #2240): 714 -> 715 kB (o CI do trem mediu 16 B acima de 714 kB; o
    // trem junta 15 PRs revisados de avisos, frete e testes). Regra do dono: o teto sobe, nada foi
    // trocado por algo mais arriscado.
    // 29/11/2026 (PR #2238): 714 -> 715 kB. O CI mediu 714,37 kB com a
    // confirmação do pedido recente. Mantém a proteção do checkout sem cortes.
    // 29/11/2026 (trem-253): 715 -> 716 kB. O trem junta o #2238 (recibo no checkout) sobre o trem-252;
    // as duas subidas para 715 nao se somam: o CI do trem mediu 714,84 kB, e 716 ficou como folga.
    // Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 30/11/2026 (trem-258, PR #2326): 716 -> 717 kB. O CI do trem mediu 716,05 kB (50 B acima de
    // 716 kB) com a soma dos textos da vitrine do #2308 (PIX com sessao vencida), #2320 e #2324 (pedido
    // estornado sem falar em cartao no PIX) e do contorno do #2323. Regra do dono: o teto sobe, nada
    // foi trocado por algo mais arriscado.
    // 30/11/2026 (lote-787, PR #2327, avisos urgentes antes dos pedidos): pedia 716 -> 717 kB; no trem-259 entra
    // junto com o trem-258 (o teto final do trem-259 esta no fim deste bloco). O CI do lote mediu
    // 716,04 kB (36 B acima). Nenhum codigo da vitrine mudou: a tela Avisos do painel passou a importar
    // o recado "abrir Pedidos em aberto" (atalho-do-inicio-para-pedidos) e o Rollup reagrupou os
    // pedacos compartilhados. Build local no mesmo comando, sobre a 1.5.255: base 715,63 kB, lote
    // 716,05 kB, lote sem esse import 715,47 kB. Regra do dono: o teto sobe, nada foi trocado por algo
    // mais arriscado.
    // 01/12/2026 (lote-801, 1a visita mostra a 1a pagina do catalogo): 716 -> 717 kB. O build
    // local (IKCOUS_IDENTITY_MODE=fixture) mediu 715,95 kB (base 715,91: +~40 B da lista parcial
    // na vitrine, busca e favoritos), 50 B abaixo de 716; sobe 1 kB de folga para o ruido de hash
    // dos chunks no CI. Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 01/12/2026 (trem-259, sobre a 1.5.257): 717 -> 718 kB. O build local (fixture) do trem inteiro mediu
    // 716,95 kB: 50 B abaixo de 717, menos que o ruido maquina/CI (~70 B). Somam na vitrine o lote-795
    // (releitura do produto), o lote-801 (1a pagina do catalogo), o lote-797 (lista longa leve) e o
    // reagrupamento de pedacos do #2327. Proximo 1 kB. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // Com o lote-800 (aviso em massa) no fim do trem, o build local mediu 717,11 kB (o reagrupamento de
    // pedacos passou 717): os 718 ficam com 0,89 kB de folga.
    // 02/12/2026 (edicao offline do produto, #2377): 718 -> 719 kB. O CI mediu 718,09 kB (94 B acima):
    // a releitura por campo e a regra de conflito da fila offline (src/lib/conflito-da-edicao-offline.ts)
    // entram no pedaco do painel de produtos. Proximo 1 kB para o ruido de hash dos chunks. Nenhum codigo
    // cortado. Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 02/12/2026 (trem 1, banner que guarda a arte): 719 -> 720 kB. Medido 718,72 kB com todas as pecas
    // do trem juntas (folga de 0,28 kB, menos que o ruido de hash dos chunks). Nenhum codigo cortado.
    // Regra do dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 02/12/2026 (vitrine avisa quando mostra so parte da loja, #2398): 720 -> 721 kB. O build local
    // (fixture) depois de juntar com a base nova (trem 1 + #2441 + #2442) mediu 720,4 kB (painel 639,38 kB):
    // 0,4 kB acima dos 720 kB da base e 0,6 kB abaixo de 721 kB. O aviso de lista incompleta
    // (FaixaDeCatalogoParcial), a continuacao de onde parou no StoreContext e a linha da ordem por preco na
    // Home e na Busca nao viram React.lazy: o aviso aparece justo quando a rede falhou, e um pedaco
    // carregado sob demanda nao chegaria. Nada do painel entrou na vitrine. Nenhum codigo cortado. Regra do
    // dono: o teto sobe, nada foi trocado por algo mais arriscado.
    // 02/12/2026 (trem 5, #2398 + canais realtime que nao ficam surdos): 721 -> 722 kB. O build local
    // (fixture) do lote combinado mediu 721,06 kB (58 B acima de 721 kB; painel 639,24 kB, folga 0,76 kB):
    // soma a faixa/retomada de catalogo parcial (#2398) com a fila de saidas e reconexao realtime
    // (realtime-saidas, realtimeSyncEngine e hooks compartilhados). 722 kB deixa 0,94 kB de folga para
    // ruido de brotli/hash no CI. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 8, blindagens de navegacao, produto, perfil e perguntas): 722 -> 724 kB. O build local
    // (fixture) do lote combinado mediu 722,68 kB (679 B acima de 722 kB; painel 640,5 kB, folga 0,5 kB):
    // soma as blindagens de View Transitions/historico/preload no App, folha/share em ProductView,
    // UserProfileView, useQuestions, useOnlineStatus e upload de capa/avatar. 724 kB deixa ~1,32 kB de
    // folga acima do ruido de brotli/hash no Linux CI. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 03/12/2026 (Trem Front Hardening sobre app-major-upgrade-wmc8x2, 65ada741): 724 -> 726 kB. O build
    // local (fixture) do trem integrado mediu 724,05 kB (47 B acima de 724 kB; painel 640,81 kB, folga
    // 0,19 kB abaixo de 641 kB): soma as blindagens de AuthContext, CartContext, useOrders/useProducts/
    // useEstornosDoPedido, PrivacidadeEMeusDados, AccountSettingsView, CartView e recuperacao de chunk.
    // Teto = Math.ceil(724,05) + 1 = 726 kB (folga de 1,95 kB para o ruido de brotli/hash no Linux CI).
    // Nenhuma protecao de seguranca cortada. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 9 + escala 300, 14 pecas, combinado com #2452): 726 -> 728 kB. O build local
    // (fixture) combinado mediu 725,78 kB (so 0,22 kB abaixo de 726 kB; painel 642,22 kB, 1,78 kB abaixo
    // de 644 kB): soma ProfileView/useBanners/FavoritesContext, modo passivo do useOnlineStatus, comparador
    // do StoreContext, throttle/LRU de perguntas/avaliacoes e pool de estornos sobre o Trem Front Hardening.
    // Teto = Math.ceil(725,78) + 2 = 728 kB (folga de 2,22 kB para ruido de brotli/hash no Linux CI).
    // Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 11 combinado com trem 10 #2456 na base 62d24315): 728 -> 730 kB. Antes (base
    // pos-trem 10): 726,03 kB; combinado (trem 10 + trem 11, checkout/carrinho/rascunhos/L19a/MP) mediu
    // 726,82 kB no build local (fixture) — so 1,18 kB abaixo de 728 kB (abaixo da variacao historica
    // de ~1,78 kB do brotli no Linux CI). Teto = 730 kB (folga de 3,18 kB). Nenhum codigo cortado.
    // Regra do dono: o teto sobe.
    // 03/12/2026 (trem 16 sobre cc3adfd9c: T28-A, T29-A, T29-B, T34-A, T35-B, T40-A na vitrine):
    // 730 -> 734 kB. A base pos-trem 14/15 ja estava sem folga (~729,1 kB); o trem 16 mediu 730,59 kB
    // no fixture local (+587 B acima de 730 kB). Teto = 734 kB (folga de 3,41 kB para ruido de
    // brotli/hash no Linux CI e nota da 1.5.264). Nenhuma protecao cortada. Regra do dono: o teto sobe.
    // 06/12/2026 (redesenho da loja): 735,94 kB no build fixture, contra
    // 732,43 kB na base. Teto de 739 kB.
    // Após juntar a base ao PR #2152, o fixture mediu 740,89 kB Brotli.
    // Teto de 743 kB (2,11 kB de margem); os outros limites ficam iguais.
    // 09/12/2026 (digital/rosto, front adormecido): 743 -> 750 kB. O build ja trocava o WebAuthn do
    // auth-js por um stub (authSemWebAuthn); o passkey nativo do Supabase precisa dele de volta (+2,2 a
    // 3,8 kB Brotli no vendor), mais passkey-login, os botoes na entrada e na conta e o pedaco lazy da
    // secao Digital ou rosto (+~2,5 kB). O CI mediu 748,28 kB (base 740,89 kB: +7,4 kB); teto 750 kB com
    // 1,72 kB de margem.
    // Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 09/12/2026 (lote F2: parcelas "em Nx" no painel + variacao sem caractere invisivel): 750 -> 752 kB.
    // Fixture local: 750,17 kB contra 748,23 kB na base 19c173371 (+1,94 kB), 169 B acima de 750.
    // Teto 752 kB com 1,83 kB de margem; painel, CSS e leitor ficam iguais. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.286: venda no balcao no celular + endereco da visitante no checkout):
    // 752 -> 755 kB. O CI mediu 752,24 kB (235 B acima de 752); teto 755 kB com 2,76 kB de margem.
    // Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.288: rascunho do endereco, recuperar senha, sino em rede fraca): 755 -> 759 kB.
    // Fixture local 756,82 kB (+1,82 kB acima de 755); teto 759 kB com 2,18 kB de margem. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.290: pedidos, avisos, produtos, cupom e conta): 759 -> 763 kB.
    // Fixture local 760,38 kB; teto 763 kB com 2,62 kB de margem. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.294: preco conferido antes de cobrar e sessao vencida): 763 -> 766 kB.
    // Fixture local 763,49 kB; teto 766 kB com 2,51 kB de margem. Regra do dono: o teto sobe.
    // 11/12/2026 (1.5.298: datas na virada do ano e loja em manutencao): 766 -> 770 kB.
    // Fixture local 765,99 kB; teto 770 kB com 4,01 kB de margem. Regra do dono: o teto sobe.
    // 12/12/2026 (1.5.313): 770 -> 775 kB (lotes de carrinho, busca e login somam alguns kB; subo antes para o teste do CI nao ficar escondido por um build vermelho). Regra do dono: o teto sobe.
    limit: "775 kB",
    webpack: false,
    // Sem medida de TEMPO: o plugin `@size-limit/time` (que rodava o bundle em
    // Chrome headless e puxava o `extract-zip`) saiu das dependencias, entao
    // nao existe chave `running` aqui. O portao e o TAMANHO da entrega.
  },
  {
    // Painel (novo, 26/09/2026): só o que fica atrás do portão do admin
    // (`AdminAreaGate` -> `AdminArea.tsx` -> `src/views/admin/**`, e o
    // prefetch por hover de `usePrefetchOnHover.ts`) — o lojista baixa
    // depois de o servidor confirmar `is_admin`, nunca um visitante da loja.
    // Decisão do dono (26/09/2026, "Painel 450 · cliente 550"): medido
    // 402,44 kB no fixture de 26/09 (o recharts sozinho ~81 kB; Financeiro,
    // CRM e Devoluções do PR #666 ~78 kB) — teto de 450 kB, folga de ~48 kB.
    //
    // 15/10/2026 — teto 450 -> 455 kB (decisão técnica, sem ganho honesto
    // disponível). Lote da noite 15/10: 39 ajustes de tela juntos; cada ramo
    // cabia sozinho. Medido: base do lote (ebb23ba2) 448,11 kB; lote 3 inteiro
    // 451,38 kB (+3,27 kB) — CI 451,32 kB. O crescimento é código de comportamento
    // novo e espalhado (cupom do PDV, "Desfazer" com confirmação, banners,
    // recibo, Mercado Pago), sem duplicata nem dependência nova; `import()`
    // não ajuda porque o portão SOMA todos os chunks do painel. Cliente fica
    // em 522,77/550 kB, sem mudança de teto.
    //
    // 15/10/2026 — lote 4 da noite (PR #883; propôs 455 -> 460, superado pela
    // soma no fim deste comentário). Lotes 1-4 da noite
    // 15/10 medidos 455,5 kB (CI; 455,3 kB local); folga para o lote de
    // categorias/identidade da loja. Os 6 ramos do lote 4 são comportamento
    // novo (galeria do produto, painel do início, pedido ao vivo, avisos/push),
    // sem dependência nova. Código morto que sobrou da resolução dos conflitos
    // (`fundirPedidoDoHook`, `urlDoPedidoNoPush`) não pesa no pacote: o
    // Rollup já o descarta, então apagá-lo não devolve nenhum byte.
    //
    // 15/10/2026 — teto 455 -> 460 kB (decisão técnica do hub, não do dono, no
    // PR #885 que integra os lotes de banco 36 a 41). Medido depois de juntar a
    // base com o #882: painel 459,61 kB (base c67d95ea 448,04; +3,5 do #882; +8,0
    // dos lotes 36 a 41). O +8,0 é funcionalidade real, sem duplicata nem
    // import estático errado: privacidade dos clientes 2,8, gerenciar categorias
    // 2,6, "Sobre a loja" 1,1, formulário e lista de produtos 0,8, ajustes 0,3,
    // o resto em sobras pequenas. Folga de 0,39 kB de propósito. Reduzir de
    // verdade (recharts, ~141 kB de módulos; tus-js-client, ~26 kB) fica na fila.
    //
    // 15/10/2026 — teto 460 -> 464,5 kB (decisão técnica, ao trazer a base
    // para o PR #883). As duas pontas crescem juntas e cada uma cabia sozinha em
    // 460: a base (#885, lotes 36 a 41) mede 459,61 kB e o lote 4 (#883) soma
    // +4,4 kB (cartão de avisos do aparelho; galeria do produto, painel do
    // início e pedido ao vivo já estavam na conta dos 455,5 kB). Medido com as
    // duas juntas: painel 462,83 kB; teto = medido + ~1,5 kB, arredondado a 0,5
    // acima. Sem duplicata nem dependência nova; `import()` não ajuda porque o
    // portão SOMA todos os chunks do painel. Cliente 540,36/550 kB, sem mudança.
    //
    // 15/10/2026 — teto 464,5 -> 466 kB (decisão do dono, delegada à hub em
    // 15/10/2026 ("você escolhe a melhor opção por mim"), registrada aqui; o
    // dono pode vetar e voltar a 464,5; lote R1 do
    // reembolso): +1,5 kB: bloco de reembolso em dúvida no painel, risco de
    // pagamento em dobro. Medido 465,17 kB (base 462,83; +2,34 do R1 já
    // compactado: contrato do saldo do servidor, bloco da devolução, saída dos
    // 7 dias). Código morto citado acima não devolve byte. Cliente 540,60/550.
    //
    // 16/10/2026 — teto 466 -> 467 kB (a subida anterior foi delegada à hub; a
    // sessão que coordena o lote autorizou só este passo; o dono pode vetar e
    // voltar a 466 em uma linha): +0,24 kB acima do teto, medido 466,24 kB. É a
    // chave anti-duplicação do lançamento financeiro (PR #981): chave por
    // tentativa, reaproveitada ao reabrir ou recarregar o formulário depois do
    // aviso de internet lenta. O gerador de UUID já existia e foi reaproveitado
    // (sem cópia no painel); a proteção contra recarregar a página fica.
    // 17/10/2026 — teto 467 -> 471 kB, ULTIMA subida (decisao da hub com o
    // `socio`, sob a delegacao do dono de 15/10; o dono pode vetar e voltar a
    // 467 em uma linha). Motivo: o redesenho aprovado de todas as telas do
    // painel (Clientes, Produtos, Pedidos medido 467,34 e Financeiro previsto
    // ~+2 kB). O painel carrega por tela (22 telas sob demanda), entao +3 kB
    // custam ao lojista so na primeira abertura da tela. Duas caças a economia
    // (PR #999, -4 kB; analise de 17/10, ~100 bytes) nao acharam mais gordura.
    // AJUSTE no mesmo dia: 471 -> 472 kB. O Financeiro medido somou +3,7 kB (a
    // estimativa do socio era ~+2): 471,38 kB. E a correcao da estimativa do
    // MESMO redesenho, nao uma subida nova; folga real ~0,5 kB. Duas tentativas
    // de enxugar o chunk (GPT) acharam so ~125 bytes: o brotli ja comprime a
    // repeticao.
    // REGRA: dai em diante o painel nao sobe mais; cada kB novo e pago com um
    // kB tirado de outro lugar (primeira fonte: a biblioteca de graficos).
    // 22/10/2026 (autorizado pelo dono): 472 -> 476 kB. O excesso vem das telas
    // pedidas pelo dono no painel redesenhado (Avisar clientes, Financeiro,
    // Banners, ficha do pedido e alertas), lote da versao 1.5.53.
    // 24/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 476 -> 480 kB na 1.5.65 (folhas do Financeiro, Caixa na frente e barra de
    // cima do painel). Medido no CI do commit de merge: 476,02 kB, 20 B acima do
    // teto (o mesmo codigo mediu 475,97 kB no PR: o hash dos chunks oscila ~50 B).
    // 25/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 480 -> 484 kB na 1.5.73 (a tela de criar variacoes em grade passou a explicar
    // cor e tamanho juntos: resumo, atalhos e contagem). Medido 480,36 kB no PR.
    // 26/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 484 -> 488 kB na 1.5.79 (categoria em galeria com icones e as correcoes da
    // tela de produto: rascunho, Voltar das janelas, textos). Medido 484,02 kB.
    // 26/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 488 -> 490 kB no lote de correcoes do painel (PR #1134) junto com a tela de
    // produto (#1131). Comportamento real, sem dependencia nova: a folha do
    // Financeiro pergunta antes de descartar e o Voltar do celular nao perde o
    // rascunho, relatorios e avaliacoes corretos, textos e alvos de toque. Medido
    // com o merge: base sozinha 487,20 kB; com o lote 488,31 kB (CI: 488,34 kB).
    // 26/10/2026 (regra do dono: o teto sobe, nunca se troca por codigo arriscado):
    // 490 -> 494 kB para os lotes 202-205 da Caca 7 (avisos, clientes, cadastros do
    // painel). Medido no CI com o merge: 489,58 kB com so um lote, folga de 420 B.
    path: painel.map((arquivo) => `${output}/${arquivo}`),
    // 28/10/2026 (mesma regra): 494 -> 495 kB na 1.5.93 (Balcao: recibo diz quais pecas
    // diferem, "Registrar de novo" so depois de anular, fotos e Notificacoes). Base
    // 493,61 kB; o lote do Balcao sozinho deu 494,30 kB e o conjunto mede 494,13 kB.
    // 28/10/2026 (mesma regra): 495 -> 496 kB na 1.5.96 (Caca 13: Financeiro com prazo de
    // gravacao, ficha do pedido que avisa quando nao carrega tamanho e cor, Avaliacoes e Vitrines
    // sem zero falso). Base 494,33 kB; os lotes somam +0,98 kB e medem 495,31 kB (310 B acima).
    // 28/10/2026 (mesma regra): 496 -> 498 kB na 1.5.97 (Caca 14: cupom e banner salvam so o
    // que mudou, recusa de arquivo que nao e foto, frase do teto do CSV). Base 495,31 kB; os
    // lotes somam +0,86 kB e medem 496,17 kB (165 B acima); 498 deixa folga para o proximo lote.
    // 30/10/2026 (mesma regra): 498 -> 499 kB na 1.5.101 (cartao "Loja pronta" do Inicio
    // avisa e-mail da loja, pagamento pelo app e transportadora que faltam). Base 498 kB
    // cabendo por poucos bytes; com o cartao novo mede 498,07 kB (73 B acima). Nenhum codigo
    // foi trocado por algo mais arriscado para caber.
    // 02/11/2026 (mesma regra): 499 -> 501 kB na 1.5.110 (Funil do CRM mostra as visitas da loja
    // por canal, com o aviso de contagem no limite). O lote inteiro mede
    // 499,02 kB no CI (18 B acima). Nenhum codigo foi trocado por algo mais arriscado para caber.
    // 04/11/2026 (mesma regra): 501 -> 502 kB na 1.5.117 (mesmo lote; Inicio le o eco do pagamento
    // pelo app e Financeiro/Pedidos ganham textos). Medem 500,96 kB no build local, rente ao teto.
    // 04/11/2026 (mesma regra): 502 -> 503 kB na 1.5.121 (guia de pagamento, selo de cancelado sem pagamento e
    // textos de devolucao no painel de Pedidos). Medem 502,11 kB no build local, 109 B acima do teto.
    // Nada foi trocado por algo mais arriscado.
    // 05/11/2026 (mesma regra): 503 -> 504 kB na 1.5.130 (colar valor em reais, leitor de balcao e aba
    // Pagar e receber). Medem 502,99 kB no build local, 10 B abaixo do teto: folga menor que o ruido.
    // 05/11/2026 (mesma regra): 504 -> 506 kB na 1.5.135 (Inicio, Ajustes e Minha loja avisam e travam o salvar
    // quando a leitura da loja falha; pergunta ao sair da ficha do pedido com anotacao nao salva; fotos da
    // devolucao se renovam). Medem 505,27 kB no build local (1,27 kB acima do teto; a 1.5.134, ja juntada, media
    // 504,001 kB e reprovou por 1 B no CI). Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 506 -> 507 kB na 1.5.136 (frete salva so o que mexeu e mescla dois aparelhos,
    // lista de clientes com Administradores primeiro, erro acessivel nos campos, avisos do painel). Medem 506,55 kB
    // no build local, 547 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 507 -> 509 kB na 1.5.137 (cadastro de produto trava ao salvar e junta fotos, estoque
    // na primeira variacao, financeiro, banners, aviso de cor clara). Medem 508,03 kB no build local, 1,03 kB acima do
    // teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 509 -> 511 kB na 1.5.141 (frete que guarda a chave, perguntas e avaliacoes sem registro,
    // textos longos na ficha do cliente). Medem 509,17 kB no build local, 170 B acima do teto. Nada foi trocado por
    // algo mais arriscado.
    // 06/11/2026 (mesma regra): 511 -> 513 kB na 1.5.144 (cupons, produtos sem estoque, devolucao, datas, pedidos).
    // Medem 511,45 kB no build local, 446 B acima do teto. Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 513 -> 515 kB na 1.5.147 (mediu 513,51 kB no build local, 510 B acima do teto). Nada foi trocado por algo mais arriscado.
    // 06/11/2026 (mesma regra): 515 -> 518 kB na 1.5.148 (foto do produto por teclado, foco apos excluir, editor de foto no iPhone; mediu 515,05 kB). Nada foi trocado por algo mais arriscado.
    // 07/11/2026 (mesma regra): 518 -> 519 kB na 1.5.151 (mediu 517,80 kB local). Regra do dono: o teto sobe.
    // 07/11/2026 (mesma regra): 522 -> 526 kB na 1.5.156 (mediu 524,49 kB local: avisos que abrem o pedido, acoes do pedido com prazo, cupons, produtos e banners). Regra do dono: o teto sobe.
    // 07/11/2026 (mesma regra): 519 -> 522 kB na 1.5.153 (mediu 520,37 kB local: prazos e avisos honestos de cupons, devolucao, Mercado Pago e configuracoes). Regra do dono: o teto sobe.
    // 08/11/2026 (1.5.158): 526 -> 530 kB (prazos e avisos honestos do Inicio, CRM, Pedidos, banners e categorias; o painel media 525,62 kB, sem folga para os lotes de rede ruim). Regra do dono: o teto sobe.
    // 12/11/2026 (1.5.173): 530 -> 534 kB (aviso de numeracao esgotada no Inicio, lista de cupons e textos do painel; a base ficou a ~0,03 kB do teto e cada PR novo reprovava; subo 4 kB, mesmo passo do vitrine). Regra do dono: o teto sobe.
    // 13/11/2026 (1.5.181): 534 -> 538 kB (a etiqueta gerada em outro aparelho aparece na ficha: o painel mediu 534,003 kB no CI, 3 B acima do teto; subo 4 kB, o mesmo passo de sempre). Regra do dono: o teto sobe.
    // 15/11/2026: XLSX mínimo sem biblioteca, só no clique. Painel 539900 B,
    // 1900 B acima de 538 kB; um degrau de 4 kB autorizado no brief do dono.
    // 15/11/2026 (1.5.192): 542 -> 546 kB (planilha com datas do Excel e ajustes de classes de PC no painel; o painel mediu 542,08 kB, 84 B acima do teto; subo 4 kB, o mesmo passo de sempre). Regra do dono: o teto sobe.
    // 18/11/2026 (1.5.209): 546 -> 550 kB (o painel mediu 546,09 kB no build local, 87 B acima do teto; subo 4 kB, o mesmo passo de sempre). Regra do dono: o teto sobe.
    // 20/11/2026 (1.5.228): 550 -> 554 kB (nota da versão com 26 frases, acessibilidade/foco no painel e limpeza de invisíveis; o painel mediu 550,27 kB, 274 B acima do teto; subo 4 kB, o mesmo passo de sempre). Regra do dono: o teto sobe.
    // 21/11/2026 (1.5.230): 554 -> 558 kB (avisos de rastreio, estorno, Pix e textos do painel; o painel mediu 554,15 kB no CI, 153 B acima do teto; subo 4 kB, o mesmo passo de sempre). Regra do dono: o teto sobe.
    // 24/11/2026 (1.5.232): 558 -> 562 kB (o build mediu 558,7 kB, 700 B acima do teto, depois das folhas novas do painel e dos avisos de permissao; subo 4 kB, o mesmo passo de sempre). Regra do dono: o teto sobe.
    // 25/11/2026 (Gestao Fiscal, aba Impostos): 562 -> 578 kB (modulo novo inteiro: nucleo de calculo, cadastro, caderno das guias, medidor do MEI e arquivo do contador; o painel mediu 575 kB no build local, 13 kB acima do teto; a aba carrega so quando aberta e nada de src/lib/fiscal entra na vitrine). Regra do dono: o teto sobe.
    // 25/11/2026 (Central de Fornecedores, etapa E1): 578 -> 586 kB (tela nova inteira do painel: a lista, a folha do
    // cadastro, o cartao com os atalhos e a leitura/gravacao no banco; o painel mediu 583,53 kB no build local, 5,53 kB
    // acima do teto, e a base mediu 576,47 kB; a tela carrega so quando aberta, nada dela entra na vitrine). Medido nos
    // dois lados com o mesmo comando. O teto da vitrine NAO mexeu (704 kB): ela foi de 698,79 para 699,35 kB, os 0,56 kB
    // do registro da tela nos cinco pontos do roteador. Regra do dono: o teto sobe.
    // 27/11/2026 (lista premium do painel, aprovada pelo dono em 26/11): 586 -> 592 kB. O <select> nativo
    // de 8 telas virou a lista de escolha (folha no celular, popover no computador); o painel
    // cresceu ~5,2 kB (590,45 contra 585,25 da base): 590,45 kB no build local, 585,25 kB da base
    // no CI. Subo 6 kB (um degrau de 4 nao cobre os 4,45 kB acima) e nada foi trocado por codigo
    // mais arriscado para caber. A vitrine NAO mexeu (704 kB): foi de 700,21 para 701,03 kB, o Radix
    // Popover que o vite.config.ts poe no vendor-inicio. Regra do dono: o teto sobe.
    // 27/11/2026 (pedidos do painel so com teclado e leitor de tela, PR #2011): 592 -> 596 kB. O
    // painel mediu 592,23 kB no CI (0,23 kB acima): foco na ficha, no cartao e na paginacao e a
    // regiao que anuncia a mudanca de status. Degrau de 4 kB (o de sempre) porque os lotes do
    // balcao e do caixa que vem atras tambem crescem o painel. Nada trocado por codigo mais
    // arriscado. A vitrine NAO mexeu (704,62 de 708 kB). Regra do dono: o teto sobe.
    // 27/11/2026 (peca que volta sem tamanho, PR #2028): 596 -> 600 kB. O painel mediu 596,01 kB
    // no CI (6 B acima): o aviso da peca sem tamanho na tela do produto e o selo no cartao. Degrau
    // de 4 kB. Nada trocado por codigo mais arriscado. Regra do dono: o teto sobe.
    // 28/11/2026 (pedidos fora do periodo, PR #2078): 600 -> 604 kB. O painel mediu 600,28 kB no
    // CI (280 B acima): o aviso do pedido novo fora das datas e o cartao com a janela aberta.
    // Degrau de 4 kB. Nada trocado por codigo mais arriscado. Regra do dono: o teto sobe.
    // 28/11/2026 (notas das versoes fora do js de abertura, lote-562): 604 -> 620 kB. O texto das
    // novidades que saiu da vitrine agora mora no painel (onde a lojista le as notas): o painel
    // mediu 616,68 kB no build local. E transferencia, nao crescimento: a vitrine desceu 15 kB.
    // Nada trocado por codigo mais arriscado. Regra do dono: o teto sobe.
    // 28/11/2026 (pix pelo app recusado some do checkout, PR #2128): 620 -> 624 kB. O painel mediu
    // 620,38 kB no CI (375 B acima) com a base que ja trazia a grade que segue o preco (#2126).
    // Degrau de 4 kB. Nada trocado por codigo mais arriscado. Regra do dono: o teto sobe.
    // 28/11/2026 (planilha de clientes no painel, PR #2146): 624 -> 628 kB. O painel mediu
    // 624,56 kB no CI (564 B acima): o botao de baixar a planilha e a aba Clientes do xlsx.
    // Degrau de 4 kB. Nada trocado por codigo mais arriscado. Regra do dono: o teto sobe.
    // 29/11/2026 (trem-256, PR #2296): 628 -> 632 kB. O painel mediu 631,1 kB no CI (3,1 kB acima)
    // so pela soma de componentes ja aprovados: #2277 (sino do PIX pago depois do cancelamento, 627,68
    // sozinho), #2290 (border-solid em 52 arquivos do painel), #2279/#2288 (chave fina e Cancelar que
    // pergunta), #2281/#2285 (controles e tela do pedido) e #2280 (peca entregue na troca). Proximo 1 kB
    // acima da medida. Nada trocado por codigo mais arriscado. Regra do dono: o teto sobe.
    // 29/11/2026 (versao 1.5.255, PR do pacote apos o #2296): 632 -> 633 kB. O painel mediu 78 B acima de 632
    // so pela nota da lojista da 1.5.255 e a versao nova (o texto das notas vive no painel); o #2295 tinha
    // deixado 280 B de folga. Proximo 1 kB. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 30/11/2026 (versao 1.5.256, PR do pacote apos o #2312): 633 -> 634 kB. O painel mediu 17 B acima de 633
    // so pela nota da lojista da 1.5.256 e a versao nova (o texto das notas vive no painel); o #2310 (contorno dos
    // botoes) tinha deixado 0,23 kB de folga. Proximo 1 kB. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 29/11/2026 (lote-787, avisos urgentes antes dos pedidos): o lote soma ~0,53 kB ao painel (build local no
    // mesmo comando, sobre a 1.5.255: base 632,76 kB, lote 633,29 kB; o grupo "Pedidos cancelados" no topo, o
    // cartao "Mais N pedidos esperando" e o reagrupamento de pedacos do import do atalho de Pedidos). Sobre a
    // 1.5.256 o lote mediu 633,54 kB local: cabe nos 634 kB que ela trouxe; o teto nao mexe.
    // 01/12/2026 (LOTE-798, CRM deixado aberto): 634 -> 635 kB. O painel mediu 633,998 kB local (fixture),
    // 2 B abaixo do teto: passar so por bytes cai com o ruido maquina/CI. O acrescimo (~1 kB) e a lista do
    // CRM relendo ao voltar ao app e com a conexao ao vivo de volta, as visitas do funil, o "atualizado as
    // HH:MM" e a releitura a cada 15 min. Proximo 1 kB. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 01/12/2026 (trem-259, sobre a 1.5.257): 635 -> 638 kB. O build local (fixture) do trem inteiro mediu
    // 637,23 kB (2,23 kB acima de 635) so pela soma de componentes aprovados que mexem no painel: #2321
    // (ajuda recolhivel), #2327 (avisos urgentes), #2322 (ja estornei o que falta), #2325 (lucro e impostos
    // com cancelados), #2331 (prazo do visitante), #2329 (busca de pedido), lote-798 (CRM), #2336 e lote-799
    // (ficha da cliente), #2335 (fotos), lote-802 (pergunta de descarte) e a nota da 1.5.257. Proximo 1 kB
    // acima da medida. Nenhum codigo cortado. Regra do dono: o teto sobe. Com o lote-800 (aviso em massa)
    // no fim do trem, o build local mediu 637,11 kB (o reagrupamento de pedacos mudou): 0,89 kB de folga.
    // 02/12/2026 (apos a 1.5.261): 638 -> 640 kB. O CI da propria base (PR so de ferramenta, #2403) mediu
    // 638,08 kB, 84 B acima do teto: o painel cresceu com as correcoes ja juntadas (edicao de produto
    // feita sem internet, categoria apagada em outro aparelho, avisos do painel). Sem teto novo, todo PR
    // abre vermelho em "Build e tamanho" sem ter mexido no painel. 2 kB: cobre o ruido maquina/CI e os
    // PRs de painel ja aprovados e na fila. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 02/12/2026 (trem 6): 640 -> 641 kB. O build local (fixture) mediu 640,1 kB (103 B acima de 640 kB)
    // pelas travas reais de concorrencia, rollback e fail-closed em 12 arquivos do painel nas pecas 1, 5
    // e 6 (hooks de fornecedores/cupons/banners/analytics, push, frete, devolucao e horario). Vitrine
    // segue em 722 kB (medida 721,32 kB). Proximo 1 kB. Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 9 + escala 300, 14 pecas, combinado com #2452): 641 -> 644 kB. O build local (fixture)
    // do trem antes do #2452 mediu 642 kB e o combinado mediu 642,22 kB (1,22 kB acima de 641 kB): soma as
    // blindagens de AdminUserDetailView, AdminBannersView, AdminShippingView, TransportadorasCard, paginacao de
    // cupons e teto de recebimentos por marcar. 644 kB deixa 1,78 kB de margem para hash/brotli no Linux CI.
    // Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 11 combinado com trem 10 #2456 na base 62d24315): 644 -> 647 kB. Antes (base
    // pos-trem 10): 643,37 kB; combinado (trem 10 + trem 11: rascunhos produto/politica, L19a caches
    // admin/portao e MercadoPagoSection) mediu 643,73 kB no build local (fixture) — so 0,27 kB abaixo
    // de 644 kB (estouraria com a variacao do brotli no Linux CI). Teto = 647 kB (folga de 3,27 kB).
    // Nenhum codigo cortado. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 13 combinado com #2187 e trem 12 #2459 na base 12e8b0da): 647 -> 650 kB. Antes
    // (trem 13 sobre cbb68d581): 644,7 kB; pos-merge com #2187 (origem do reembolso) e trem 12 #2459
    // (EmailDaLoja/AdminPushView) mediu 646,69 kB no build local (fixture) — so 0,31 kB abaixo de
    // 647 kB (estouraria com a variacao do brotli no Linux CI). Vitrine mediu 728,37 kB e segue em
    // 730 kB. Teto = 650 kB (folga de 3,31 kB). Nenhuma protecao cortada. Regra do dono: o teto sobe.
    // 03/12/2026 (trem 16 sobre cc3adfd9c: T33-A fatiamento de push + T38-Front-A PDV): 650 -> 654 kB.
    // A base pos-trem 14/15 ja estava sem folga (~649,6 kB); o trem 16 mediu 650,5 kB no fixture local
    // (+505 B acima de 650 kB). Teto = 654 kB (folga de 3,5 kB para ruido de brotli/hash no Linux CI e
    // nota da 1.5.264). Nenhuma protecao cortada. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.288: numeros do painel, produto no celular, perguntas): 654 -> 658 kB.
    // Fixture local 655,15 kB (+1,15 kB acima de 654); teto 658 kB com 2,85 kB de margem. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.290): 658 -> 662 kB.
    // Fixture local 659,67 kB; teto 662 kB com 2,33 kB de margem. Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.291): 662 -> 665 kB (fixture 662,15 kB). Regra do dono: o teto sobe.
    // 10/12/2026 (1.5.296): 665 -> 668 kB (fixture 664,91 kB). Regra do dono: o teto sobe.
    // 12/12/2026 (1.5.312): 668 -> 674 kB (o CI mediu 669,98 kB, 1,98 kB acima; as telas de "nao encontrado", o aviso de pagamento e o texto da pergunta de finalizar somaram; subo 6 kB com folga para os lotes seguintes). Depois dos lotes 353-358 e da nota completa o CI mediu 675,04 kB: 674 -> 682 kB (7 kB de folga para o lote 359 e a nota da proxima versao). Regra do dono: o teto sobe.
    // 12/12/2026 (1.5.313): 682 -> 688 kB (lotes de Vitrines, financeiro e foto no painel; subo antes pelo mesmo motivo). Regra do dono: o teto sobe.
    // 13/12/2026 (1.5.322): 688 -> 692 kB (pendencias a vista, barra do produto e toque duplo: fixture local 688,23 kB, 233 B acima de 688 kB). Regra do dono: o teto sobe.
    limit: "692 kB",
    webpack: false,
  },
  { path: `${output}/assets/*.css`, limit: "100 kB", webpack: false },
  {
    // C2.5 (fila do bastão 19/09, preservado): o leitor de código de barras
    // do balcão tem medida PRÓPRIA — o glue JS (chunk `leitor-zxing-*.js`,
    // nome garantido pelo manualChunks do vite.config) SOMADO ao binário WASM
    // que o vite emite do export do pacote. Os dois só viajam juntos e só
    // para quem não tem leitor nativo; medido na 3.1.4: 332.45 kB (glue
    // ~34 kB + wasm brotli) — o limite deixa folga mínima para reposição
    // de versão do pacote que não mude o contrato; subir além é decisão
    // consciente, como qualquer teto daqui. O nome previsível do chunk é o
    // que permite excluí-lo da conta de cliente/painel acima.
    path: [`${output}/assets/leitor-zxing-*.js`, `${output}/assets/*.wasm`],
    limit: "400 kB",
    webpack: false,
  },
];
