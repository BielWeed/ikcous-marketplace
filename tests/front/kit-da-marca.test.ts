// @vitest-environment node
/* eslint-disable security/detect-non-literal-fs-filename -- Todo caminho aqui nasce de mkdtemp dentro da pasta temporaria do proprio teste. */
/* eslint-disable security/detect-object-injection -- Indices sao posicoes de pixel e nomes de papel da lista fixa do contrato. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { lerKit, montarIdentidade } from "../../scripts/identidadeBootstrap";
import { type PedidoDoKit, gerarKitDaMarca } from "../../scripts/kitDaMarca";
import { prepararBadgeDaIdentidade } from "../../scripts/prepareIdentityBadge";
import {
  IDENTITY_ASSET_ROLES,
  MAX_IDENTITY_ASSET_BYTES,
  identityAssetDescriptors,
  parseStoreIdentity,
} from "../../src/lib/storeIdentity";

// Dados inventados: o repositorio e' publico.
const SUPABASE_URL = "https://abcdefghijklmnopqrst.supabase.co";
const SLUG = "loja-exemplo";
const TEMPO = 60_000;

const temporarios: string[] = [];
afterEach(async () => {
  for (const pasta of temporarios.splice(0))
    await fs.rm(pasta, { recursive: true, force: true });
});

// `dir` e' filho de uma pasta so' do teste: o que aparecer ao lado dele foi
// escrito fora do lugar.
async function area() {
  const pai = await fs.mkdtemp(path.join(tmpdir(), "kit-da-marca-"));
  temporarios.push(pai);
  return { pai, dir: path.join(pai, "kit") };
}

const pedido = (
  dir: string,
  extra: Partial<PedidoDoKit> = {},
): PedidoDoKit => ({
  dir,
  loja: SLUG,
  nome: "Loja Exemplo",
  primaria: "#863b50",
  secundaria: "#F4E7D3",
  destaque: "#C9A227",
  cidade: "Cidade Inventada",
  uf: "mg",
  ...extra,
});

const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

async function conferirPacote(dir: string) {
  const kit = await lerKit(dir, SLUG);
  const valores = JSON.parse(
    await fs.readFile(path.join(dir, SLUG, "valores.json"), "utf8"),
  );
  const linha = montarIdentidade(kit, valores, SUPABASE_URL);
  const identidade = parseStoreIdentity(linha, SUPABASE_URL);
  for (const asset of identityAssetDescriptors(kit.assets)) {
    const objeto = kit.objetos.get(asset.path);
    expect(objeto, asset.path).toBeDefined();
    const bytes = await fs.readFile(objeto?.arquivo ?? "");
    const meta = await sharp(bytes).metadata();
    expect(`image/${meta.format}`, asset.path).toBe(asset.media_type);
    expect([meta.width, meta.height], asset.path).toEqual([
      asset.width,
      asset.height,
    ]);
    expect(bytes.length).toBe(asset.bytes);
    expect(sha(bytes)).toBe(asset.sha256);
  }
  return { kit, valores, identidade };
}

async function objetoDe(dir: string, papel: "header" | "icon_192" | "og") {
  const kit = await lerKit(dir, SLUG);
  return fs.readFile(
    kit.objetos.get(kit.assets[papel].path)?.arquivo ?? "inexistente",
  );
}

async function temPixel(
  bytes: Uint8Array,
  condicao: (r: number, g: number, b: number, a: number) => boolean,
) {
  const { data } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4)
    if (condicao(data[i], data[i + 1], data[i + 2], data[i + 3])) return true;
  return false;
}
const vermelho = (r: number, g: number, b: number, a: number) =>
  a > 200 && r > 200 && g < 60 && b < 60;
const azul = (r: number, g: number, b: number, a: number) =>
  a > 200 && b > 200 && r < 60 && g < 60;

const pngLiso = (largura: number, altura: number, cor: string) =>
  sharp({
    create: { width: largura, height: altura, channels: 4, background: cor },
  })
    .png()
    .toBuffer();

async function recusaSemEscrever(
  extra: Partial<PedidoDoKit>,
  mensagem: RegExp,
) {
  const { pai, dir } = await area();
  await expect(gerarKitDaMarca(pedido(dir, extra))).rejects.toThrow(mensagem);
  expect(await fs.readdir(pai)).toEqual([]);
}

describe("kit da marca: simbolo neutro", () => {
  it(
    "gera um pacote que o bootstrap e o porteiro aceitam",
    async () => {
      const { pai, dir } = await area();
      await gerarKitDaMarca(pedido(dir));
      const { kit, valores, identidade } = await conferirPacote(dir);
      expect(valores).toEqual({
        store_name: "Loja Exemplo",
        primary_color: "#863B50",
        secondary_color: "#F4E7D3",
        accent_color: "#C9A227",
        store_city: "Cidade Inventada",
        store_state: "MG",
      });
      expect(identidade.storeName).toBe("Loja Exemplo");
      for (const papel of IDENTITY_ASSET_ROLES)
        expect(kit.assets[papel].media_type, papel).toBe("image/png");
      expect(await fs.readdir(pai)).toEqual(["kit"]);
      expect((await fs.readdir(dir)).sort()).toEqual([SLUG, "objetos"].sort());
      expect((await fs.readdir(path.join(dir, SLUG))).sort()).toEqual([
        "branding-assets.json",
        "valores.json",
      ]);
    },
    TEMPO,
  );

  it(
    "usa a cor da loja no icone e rende um selo de notificacao",
    async () => {
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir));
      const icone = await objetoDe(dir, "icon_192");
      const canto = await sharp(icone).ensureAlpha().raw().toBuffer();
      expect([...canto.subarray(0, 4)]).toEqual([0x86, 0x3b, 0x50, 255]);
      expect(await prepararBadgeDaIdentidade(icone)).toBeDefined();
    },
    TEMPO,
  );

  it(
    "duas geracoes iguais dao os mesmos sha256",
    async () => {
      const a = await area();
      const b = await area();
      await gerarKitDaMarca(pedido(a.dir));
      await gerarKitDaMarca(pedido(b.dir));
      const mapa = (dir: string) =>
        fs.readFile(path.join(dir, SLUG, "branding-assets.json"), "utf8");
      expect(await mapa(a.dir)).toBe(await mapa(b.dir));
    },
    TEMPO,
  );

  it(
    "cidade e UF ausentes viram null",
    async () => {
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir, { cidade: "  ", uf: undefined }));
      const { valores } = await conferirPacote(dir);
      expect([valores.store_city, valores.store_state]).toEqual([null, null]);
    },
    TEMPO,
  );

  it(
    "rodar de novo no mesmo lugar troca o pacote inteiro",
    async () => {
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir));
      await gerarKitDaMarca(pedido(dir, { primaria: "#1F4D3A" }));
      const { valores, identidade } = await conferirPacote(dir);
      expect(valores.primary_color).toBe("#1F4D3A");
      expect(identidade.theme.primary).toBe("#1F4D3A");
    },
    TEMPO,
  );

  it(
    "escrita interrompida nao deixa um mapa antigo valendo",
    async () => {
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir));
      await fs.rm(path.join(dir, "objetos"), { recursive: true });
      await fs.writeFile(path.join(dir, "objetos"), "no lugar da pasta");
      await expect(gerarKitDaMarca(pedido(dir))).rejects.toThrow();
      await expect(
        fs.access(path.join(dir, SLUG, "branding-assets.json")),
      ).rejects.toThrow();
    },
    TEMPO,
  );
});

describe("kit da marca: recusa antes de escrever", () => {
  it.each(["../fora", "Loja Exemplo", "", "-loja", "a".repeat(64)])(
    "slug invalido %j",
    async (loja) => {
      await recusaSemEscrever({ loja }, /slug/i);
    },
    TEMPO,
  );

  it.each(["#000000", "#12345", "vermelho", '#863B50" onload="x', ""])(
    "cor primaria recusada %j",
    async (primaria) => {
      await recusaSemEscrever({ primaria }, /cor|primaria|recusa/i);
    },
    TEMPO,
  );

  it(
    "cor secundaria e de destaque fora do formato",
    async () => {
      await recusaSemEscrever({ secundaria: "azul" }, /cor/i);
      await recusaSemEscrever({ destaque: "#GGGGGG" }, /cor/i);
    },
    TEMPO,
  );

  it(
    "nome vazio ou longo demais e UF que nao tem duas letras",
    async () => {
      await recusaSemEscrever({ nome: "   " }, /recusaria/i);
      await recusaSemEscrever({ nome: "n".repeat(161) }, /recusaria/i);
      await recusaSemEscrever({ uf: "Minas" }, /recusaria/i);
    },
    TEMPO,
  );
});

describe("kit da marca: logo da lojista", () => {
  async function logoEm(bytes: Uint8Array | string, nome = "logo.png") {
    const pasta = await fs.mkdtemp(path.join(tmpdir(), "kit-da-marca-logo-"));
    temporarios.push(pasta);
    const arquivo = path.join(pasta, nome);
    await fs.writeFile(arquivo, bytes);
    return arquivo;
  }

  it(
    "PNG 300x120 gera pacote completo e aceito, sem ampliar o cabecalho",
    async () => {
      const logo = await logoEm(await pngLiso(300, 120, "#0000FFFF"));
      const { pai, dir } = await area();
      await gerarKitDaMarca(pedido(dir, { logo }));
      const { kit } = await conferirPacote(dir);
      expect([kit.assets.header.width, kit.assets.header.height]).toEqual([
        300, 120,
      ]);
      expect(await temPixel(await objetoDe(dir, "og"), azul)).toBe(true);
      expect(await temPixel(await objetoDe(dir, "icon_192"), azul)).toBe(true);
      expect(await fs.readdir(pai)).toEqual(["kit"]);
    },
    TEMPO,
  );

  it(
    "JPEG e' aceito e sai como PNG",
    async () => {
      const jpg = await sharp(await pngLiso(240, 240, "#0000FFFF"))
        .jpeg()
        .toBuffer();
      const logo = await logoEm(jpg, "logo.jpg");
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir, { logo }));
      const { kit } = await conferirPacote(dir);
      expect(kit.assets.header.media_type).toBe("image/png");
    },
    TEMPO,
  );

  it(
    "logo transparente da mesma cor da loja nao some no icone",
    async () => {
      const marca = await sharp({
        create: {
          width: 300,
          height: 300,
          channels: 4,
          background: "#00000000",
        },
      })
        .composite([
          { input: await pngLiso(100, 100, "#863B50FF"), left: 100, top: 100 },
        ])
        .png()
        .toBuffer();
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir, { logo: await logoEm(marca) }));
      const icone = await objetoDe(dir, "icon_192");
      const canto = await sharp(icone).ensureAlpha().raw().toBuffer();
      expect([...canto.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    },
    TEMPO,
  );

  it(
    "o desenho do icone adaptativo cabe na area segura, com logo largo ou sem logo",
    async () => {
      // Logo largo com tinta nos quatro cantos: o pior caso para o recorte.
      const ponto = await pngLiso(20, 20, "#0000FFFF");
      const largo = await sharp(await pngLiso(300, 120, "#00000000"))
        .composite([
          { input: ponto, left: 0, top: 0 },
          { input: ponto, left: 280, top: 0 },
          { input: ponto, left: 0, top: 100 },
          { input: ponto, left: 280, top: 100 },
        ])
        .png()
        .toBuffer();
      for (const logo of [await logoEm(largo), null]) {
        const { dir } = await area();
        await gerarKitDaMarca(pedido(dir, { logo }));
        const kit = await lerKit(dir, SLUG);
        const maskable = await sharp(
          kit.objetos.get(kit.assets.maskable_512.path)?.arquivo,
        )
          .ensureAlpha()
          .raw()
          .toBuffer();
        let tinta = 0;
        let maisLonge = 0;
        for (let y = 0; y < 512; y++)
          for (let x = 0; x < 512; x++) {
            const i = (y * 512 + x) * 4;
            // Fundo = a cor do primeiro pixel; o resto e' desenho.
            if (
              [0, 1, 2].every(
                (c) => Math.abs(maskable[i + c] - maskable[c]) <= 8,
              )
            )
              continue;
            tinta++;
            maisLonge = Math.max(maisLonge, Math.hypot(x - 255.5, y - 255.5));
          }
        expect(tinta).toBeGreaterThan(100);
        expect(maisLonge).toBeLessThanOrEqual(0.4 * 512);
      }
    },
    TEMPO,
  );

  it(
    "SVG nao carrega arquivo local nem endereco de rede",
    async () => {
      const alvo = await logoEm(await pngLiso(8, 8, "#FF0000FF"), "alvo.png");
      const vermelhoBytes = await fs.readFile(alvo);
      let pedidos = 0;
      const servidor = http.createServer((_req, res) => {
        pedidos++;
        res.end(vermelhoBytes);
      });
      await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
      try {
        const endereco = servidor.address();
        const porta = typeof endereco === "object" ? endereco?.port : 0;
        const rede = `http://127.0.0.1:${porta}/a.png`;
        const disco = pathToFileURL(alvo).href;
        const svg = (referencias: string, cabeca = "") =>
          `${cabeca}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xi="http://www.w3.org/2001/XInclude" width="100" height="100"><rect width="100" height="100" fill="#0000FF"/>${referencias}</svg>`;
        const imagem = (href: string) =>
          `<image width="60" height="60" href="${href}"/>`;
        const arquivo = await logoEm(
          svg(
            [
              imagem(disco),
              imagem(alvo.split(path.sep).join("/")),
              imagem("alvo.png"),
              imagem(rede),
              `<style>@import url("${rede}");</style>`,
              `<xi:include href="${disco}"/>`,
            ].join(""),
            `<?xml-stylesheet type="text/css" href="${rede}"?>`,
          ),
          "logo.svg",
        );
        const { dir } = await area();
        await gerarKitDaMarca(pedido(dir, { logo: arquivo }));
        const header = await objetoDe(dir, "header");
        expect(await temPixel(header, azul)).toBe(true);
        expect(await temPixel(header, vermelho)).toBe(false);
        expect(pedidos).toBe(0);

        // Controle: o mesmo desenho com a imagem EMBUTIDA aparece vermelho,
        // entao o detector enxerga uma carga quando ela acontece.
        const embutido = await logoEm(
          svg(
            imagem(`data:image/png;base64,${vermelhoBytes.toString("base64")}`),
          ),
          "controle.svg",
        );
        const controle = await area();
        await gerarKitDaMarca(pedido(controle.dir, { logo: embutido }));
        expect(
          await temPixel(await objetoDe(controle.dir, "header"), vermelho),
        ).toBe(true);
      } finally {
        servidor.close();
      }
    },
    TEMPO,
  );

  it(
    "SVG pequeno e' desenhado grande e o arquivo original nao entra no pacote",
    async () => {
      // Com a marca de ordem de bytes (BOM) na frente, como varios editores do
      // Windows salvam.
      const logo = await logoEm(
        `${String.fromCharCode(0xfeff)}<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><script>alert(1)</script><rect width="20" height="10" fill="#0000FF"/></svg>`,
        "logo.svg",
      );
      const { dir } = await area();
      await gerarKitDaMarca(pedido(dir, { logo }));
      const { kit } = await conferirPacote(dir);
      expect([kit.assets.header.width, kit.assets.header.height]).toEqual([
        1024, 512,
      ]);
      for (const objeto of kit.objetos.values()) {
        expect(objeto.mime).toBe("image/png");
        const texto = (await fs.readFile(objeto.arquivo)).toString("latin1");
        expect(texto).not.toContain("<script");
      }
    },
    TEMPO,
  );

  it(
    "recusa o que nao e' imagem, vazio, grande demais e todo transparente",
    async () => {
      await recusaSemEscrever(
        { logo: await logoEm("isto e' um texto") },
        /PNG, JPEG ou SVG/,
      );
      await recusaSemEscrever({ logo: await logoEm("") }, /vazio/i);
      const gigante = Buffer.alloc(MAX_IDENTITY_ASSET_BYTES + 1);
      gigante.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      await recusaSemEscrever({ logo: await logoEm(gigante) }, /grande/i);
      await recusaSemEscrever(
        { logo: await logoEm(await pngLiso(50, 50, "#00000000")) },
        /transparente/i,
      );
      const corrompido = (await pngLiso(200, 200, "#0000FFFF")).subarray(0, 60);
      await recusaSemEscrever(
        { logo: await logoEm(corrompido) },
        /ler a imagem/i,
      );
      await recusaSemEscrever(
        { logo: path.join(tmpdir(), "kit-da-marca-nao-existe.png") },
        /ler o logo/i,
      );
    },
    TEMPO,
  );

  it(
    "recusa imagem com pixels demais, mesmo com poucos bytes",
    async () => {
      const bomba = await sharp({
        create: {
          width: 9000,
          height: 9000,
          channels: 3,
          background: "#FFFFFF",
        },
        limitInputPixels: false,
      })
        .png({ compressionLevel: 9 })
        .toBuffer();
      expect(bomba.length).toBeLessThan(MAX_IDENTITY_ASSET_BYTES);
      await recusaSemEscrever({ logo: await logoEm(bomba) }, /ler a imagem/i);
    },
    TEMPO,
  );
});

describe("kit da marca: lancador", () => {
  const rodar = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [path.resolve("scripts/frota/kit-da-marca.mjs"), ...args],
      { encoding: "utf8", timeout: TEMPO },
    );
  const argumentos = (dir: string, loja = SLUG) => [
    "--dir",
    dir,
    "--loja",
    loja,
    "--nome",
    "Loja Exemplo",
    "--primaria",
    "#863B50",
    "--secundaria",
    "#F4E7D3",
    "--destaque",
    "#C9A227",
  ];

  it(
    "empacota o nucleo e grava o pacote",
    async () => {
      const { dir } = await area();
      const saida = rodar(...argumentos(dir));
      expect(saida.stderr).toBe("");
      expect(saida.status).toBe(0);
      expect(saida.stdout).toContain("valores.json");
      await conferirPacote(dir);
    },
    TEMPO,
  );

  it(
    "sai com 1 e nao escreve com slug ruim, flag desconhecida ou faltando",
    async () => {
      const { pai, dir } = await area();
      expect(rodar(...argumentos(dir, "Loja Ruim")).status).toBe(1);
      expect(rodar(...argumentos(dir), "--cor", "x").status).toBe(1);
      const semNome = rodar("--dir", dir, "--loja", SLUG);
      expect(semNome.status).toBe(1);
      expect(semNome.stderr).toContain("--nome");
      expect(await fs.readdir(pai)).toEqual([]);
    },
    TEMPO,
  );
});
