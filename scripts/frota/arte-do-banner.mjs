/**
 * A arte do banner de boas-vindas (banner-da-loja.mjs): a logo numa placa sobre
 * a cor da loja, com o nome e uma saudação neutra. Só desenha: sem rede.
 *
 * As caixas são as da vitrine (src/components/ui/custom/BannerCarousel.tsx):
 *  - celular e tablet (menos de 1024 px de largura): caixa 2:1, que a foto
 *    cobre inteira (375 x 188 num celular comum, até 1023 x 512);
 *  - computador: caixa 4:1 com a foto inteira (object-contain), cantos
 *    arredondados, até 1376 x 344;
 *  - com mais de um banner, as bolinhas do carrossel ficam no pé da caixa.
 * Nada é escrito por cima pela vitrine (a linha vai com os textos desligados).
 */
import sharp from "sharp";

const CELULAR = { largura: 1200, altura: 600 };
const COMPUTADOR = { largura: 1920, altura: 480 };
const SAUDACAO = "Que bom ter você aqui";

const BRANCO = "#FFFFFF";
const PRETO = "#000000";
const PLACA_ESCURA = "#18181B";
// fonte do sistema: o Inter do app é WOFF2, que o desenhador de texto não abre
const FONTE = "Segoe UI, Arial, Sans";
const RESPIRO = 36;
const PE_DAS_BOLINHAS = 60;

export class ErroDaArte extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "ErroDaArte";
  }
}

// ─── cor ────────────────────────────────────────────────────────────────────

const rgb = (hex) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const emHex = (canais) =>
  `#${[...canais].map((c) => c.toString(16).padStart(2, "0")).join("")}`;

function luminancia(canais) {
  const [r, g, b] = [...canais].map((c) => {
    const n = c / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(a, b) {
  const [menor, maior] = [luminancia(a), luminancia(b)].sort((x, y) => x - y);
  return (maior + 0.05) / (menor + 0.05);
}

/** Branco ou preto, o que mais aparece sobre a cor (sempre 4,5:1 ou mais). */
const tintaSobre = (hex) =>
  contraste(rgb(BRANCO), rgb(hex)) >= contraste(rgb(PRETO), rgb(hex))
    ? BRANCO
    : PRETO;

// ─── a logo ─────────────────────────────────────────────────────────────────

/**
 * Recorta a margem vazia (transparente, ou da cor lisa do fundo: nunca o
 * desenho) e escolhe a placa em que a logo aparece: o próprio fundo liso dela;
 * transparente, o branco ou o escuro, o que contrasta com mais pontos dela.
 */
async function prepararLogo(png) {
  const { data, info } = await sharp(png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const ponto = (x, y) => {
    const i = (y * width + x) * 4;
    return data.subarray(i, i + 4);
  };
  const canto = ponto(0, 0);
  const diferente = (p) =>
    p.subarray(0, 3).some((c, i) => Math.abs(c - canto.at(i)) > 10);
  const mesmaBorda = (p) => p[3] === 255 && !diferente(p);
  let fundoLiso = canto[3] === 255;
  for (let x = 0; fundoLiso && x < width; x++) {
    fundoLiso = mesmaBorda(ponto(x, 0)) && mesmaBorda(ponto(x, height - 1));
  }
  for (let y = 0; fundoLiso && y < height; y++) {
    fundoLiso = mesmaBorda(ponto(0, y)) && mesmaBorda(ponto(width - 1, y));
  }

  const caixa = { esquerda: width, topo: height, direita: -1, baixo: -1 };
  let transparente = false;
  let apareceNoBranco = 0;
  let apareceNoEscuro = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = ponto(x, y);
      if (p[3] < 250) transparente = true;
      if (p[3] >= 128) {
        const cor = p.subarray(0, 3);
        if (contraste(cor, rgb(BRANCO)) >= 2) apareceNoBranco++;
        if (contraste(cor, rgb(PLACA_ESCURA)) >= 2) apareceNoEscuro++;
      }
      if (fundoLiso ? !diferente(p) : p[3] <= 8) continue;
      caixa.esquerda = Math.min(caixa.esquerda, x);
      caixa.direita = Math.max(caixa.direita, x);
      caixa.topo = Math.min(caixa.topo, y);
      caixa.baixo = Math.max(caixa.baixo, y);
    }
  }
  if (caixa.direita < 0) {
    throw new ErroDaArte(
      "a logo não tem nada visível (toda transparente ou de uma cor só).",
    );
  }
  const recorte = {
    left: caixa.esquerda,
    top: caixa.topo,
    width: caixa.direita - caixa.esquerda + 1,
    height: caixa.baixo - caixa.topo + 1,
  };
  let placa = BRANCO;
  if (fundoLiso) placa = emHex(canto.subarray(0, 3));
  else if (transparente && apareceNoEscuro > apareceNoBranco) {
    placa = PLACA_ESCURA;
  }
  return {
    data: await sharp(png).extract(recorte).png().toBuffer(),
    width: recorte.width,
    height: recorte.height,
    placa,
  };
}

/** A logo na caixa, na proporção dela; logo pequena cresce no máximo 2 vezes. */
async function logoNaCaixa(logo, larguraMax, alturaMax) {
  const escala = Math.min(larguraMax / logo.width, alturaMax / logo.height, 2);
  const width = Math.max(1, Math.round(logo.width * escala));
  const height = Math.max(1, Math.round(logo.height * escala));
  return {
    data: await sharp(logo.data)
      .resize(width, height, { fit: "fill" })
      .png()
      .toBuffer(),
    width,
    height,
    ampliada: escala > 1,
  };
}

// ─── o texto ────────────────────────────────────────────────────────────────

const escapar = (t) =>
  t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Uma linha; não coube, quebra; ainda não coube, encolhe. */
async function escrever(conteudo, o) {
  const pedido = {
    text: `<span foreground="${o.cor}">${escapar(conteudo)}</span>`,
    font: `${FONTE} ${o.negrito ? "Bold " : ""}${o.tamanho}`,
    rgba: true,
    dpi: 72,
    align: o.alinhar,
  };
  const desenhar = (imagem) =>
    imagem.png().toBuffer({ resolveWithObject: true });
  let r = await desenhar(sharp({ text: pedido }));
  if (r.info.width > o.larguraMax) {
    r = await desenhar(sharp({ text: { ...pedido, width: o.larguraMax } }));
  }
  if (r.info.width > o.larguraMax || r.info.height > o.alturaMax) {
    r = await desenhar(
      sharp(r.data).resize({
        width: o.larguraMax,
        height: o.alturaMax,
        fit: "inside",
      }),
    );
  }
  return { data: r.data, width: r.info.width, height: r.info.height };
}

/** Nome (se houver), traço de destaque e saudação, com as alturas somadas. */
async function bloco({ nome, tinta, alinhar, larguraMax, medidas }) {
  const comum = { cor: tinta, alinhar, larguraMax };
  // sozinha, a saudação é o único texto: vai maior
  const tamanho = Math.round(medidas.saudacao * (nome ? 1 : 1.3));
  const saudacao = await escrever(SAUDACAO, {
    ...comum,
    tamanho,
    alturaMax: tamanho * 2,
  });
  if (!nome) {
    return { nome: null, saudacao, altura: saudacao.height, traco: null };
  }
  const titulo = await escrever(nome, {
    ...comum,
    negrito: true,
    tamanho: medidas.nome,
    alturaMax: medidas.nomeAlturaMax,
  });
  const traco = { width: 96, height: 8, folga: medidas.folga };
  return {
    nome: titulo,
    saudacao,
    traco,
    altura: titulo.height + 2 * traco.folga + traco.height + saudacao.height,
  };
}

// ─── a composição ───────────────────────────────────────────────────────────

async function compor({ largura, altura }, cores, placa, texto, logo, x) {
  const { primaria, tinta, destaque } = cores;
  const traco = texto.traco
    ? `<rect x="${x.traco}" y="${x.topoDoTexto + texto.nome.height + texto.traco.folga}" width="${texto.traco.width}" height="${texto.traco.height}" rx="4" fill="${destaque}"/>`
    : "";
  const fundo = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${altura}">
<defs><filter id="sombra" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter></defs>
<rect width="${largura}" height="${altura}" fill="${primaria}"/>
<circle cx="0" cy="0" r="${Math.round(altura * 0.32)}" fill="${tinta}" fill-opacity="0.07"/>
<circle cx="${largura}" cy="${altura}" r="${Math.round(altura * 0.32)}" fill="${tinta}" fill-opacity="0.07"/>
<rect x="${placa.left}" y="${placa.top + 10}" width="${placa.width}" height="${placa.height}" rx="32" fill="#000000" fill-opacity="0.22" filter="url(#sombra)"/>
<rect x="${placa.left}" y="${placa.top}" width="${placa.width}" height="${placa.height}" rx="32" fill="${placa.cor}"/>
${traco}
</svg>`,
  );
  const camadas = [
    {
      input: logo.data,
      left: placa.left + RESPIRO,
      top: placa.top + RESPIRO,
    },
  ];
  if (texto.nome) {
    camadas.push({
      input: texto.nome.data,
      left: x.nome,
      top: x.topoDoTexto,
    });
  }
  camadas.push({
    input: texto.saudacao.data,
    left: x.saudacao,
    top: x.topoDoTexto + texto.altura - texto.saudacao.height,
  });
  // JPEG: o iPhone antigo não abre WebP; 4:4:4 mantém a borda do texto nítida
  return sharp(fundo)
    .composite(camadas)
    .flatten({ background: primaria })
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toBuffer();
}

/** Tudo empilhado e centrado, acima da faixa das bolinhas. */
async function arteDoCelular(logo, nome, cores) {
  const { largura, altura } = CELULAR;
  const texto = await bloco({
    nome,
    tinta: cores.tinta,
    alinhar: "centre",
    larguraMax: 1040,
    medidas: { nome: 64, nomeAlturaMax: 150, saudacao: 36, folga: 14 },
  });
  const util = altura - PE_DAS_BOLINHAS;
  const vao = 28;
  const desenho = await logoNaCaixa(
    logo,
    760,
    Math.min(300, util - 64 - texto.altura - vao - 2 * RESPIRO),
  );
  const placa = {
    width: desenho.width + 2 * RESPIRO,
    height: desenho.height + 2 * RESPIRO,
    cor: logo.placa,
  };
  placa.left = Math.round((largura - placa.width) / 2);
  placa.top = Math.round((util - placa.height - vao - texto.altura) / 2);
  const centro = (w) => Math.round((largura - w) / 2);
  const bytes = await compor(CELULAR, cores, placa, texto, desenho, {
    topoDoTexto: placa.top + placa.height + vao,
    nome: texto.nome && centro(texto.nome.width),
    saudacao: centro(texto.saudacao.width),
    traco: texto.traco && centro(texto.traco.width),
  });
  return { bytes, ampliada: desenho.ampliada };
}

/** A placa à esquerda e o texto à direita, o conjunto centrado. */
async function arteDoComputador(logo, nome, cores) {
  const { largura, altura } = COMPUTADOR;
  const texto = await bloco({
    nome,
    tinta: cores.tinta,
    alinhar: "left",
    larguraMax: 880,
    medidas: { nome: 88, nomeAlturaMax: 220, saudacao: 46, folga: 20 },
  });
  const desenho = await logoNaCaixa(logo, 640, altura - 108 - 2 * RESPIRO);
  const placa = {
    width: desenho.width + 2 * RESPIRO,
    height: desenho.height + 2 * RESPIRO,
    cor: logo.placa,
  };
  const vao = 72;
  const larguraDoTexto = Math.max(texto.nome?.width ?? 0, texto.saudacao.width);
  placa.left = Math.round((largura - placa.width - vao - larguraDoTexto) / 2);
  placa.top = Math.round((altura - placa.height) / 2);
  const x = placa.left + placa.width + vao;
  const bytes = await compor(COMPUTADOR, cores, placa, texto, desenho, {
    topoDoTexto: Math.round((altura - texto.altura) / 2),
    nome: x,
    saudacao: x,
    traco: x,
  });
  return { bytes, ampliada: desenho.ampliada };
}

/**
 * @param {{ logo: { data: Buffer }, nome: string, primaria: string,
 *   destaque?: string, semNome?: boolean }} pedido `logo` já normalizada em PNG
 *   (lerLogoDaLoja); as cores, "#RRGGBB" já conferidas
 * @returns {Promise<{ celular: Buffer, computador: Buffer, placa: string,
 *   ampliada: boolean }>}
 */
export async function desenharBanner(pedido) {
  const { primaria } = pedido;
  const logo = await prepararLogo(pedido.logo.data);
  const tinta = tintaSobre(primaria);
  // destaque que some no fundo vira a cor do texto
  const destaque =
    pedido.destaque && contraste(rgb(pedido.destaque), rgb(primaria)) >= 1.5
      ? pedido.destaque
      : tinta;
  const cores = { primaria, tinta, destaque };
  const nome = pedido.semNome ? null : pedido.nome;
  const celular = await arteDoCelular(logo, nome, cores);
  const computador = await arteDoComputador(logo, nome, cores);
  return {
    celular: celular.bytes,
    computador: computador.bytes,
    placa: logo.placa,
    ampliada: celular.ampliada || computador.ampliada,
  };
}
