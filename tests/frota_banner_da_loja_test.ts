// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes do próprio arquivo. */
/**
 * O comando que desenha e grava o banner de boas-vindas da loja ainda não
 * entregue (scripts/frota/banner-da-loja.mjs). O que este arquivo trava:
 *  - as duas artes (celular 2:1 e computador 4:1) saem nas medidas da vitrine,
 *    com a logo inteira, sem distorção e sobre uma placa em que ela aparece;
 *  - ensaio é o padrão: não lê a chave de serviço e não escreve nada;
 *  - só entra em loja sem conta, sem dona e sem entrega concluída; IKCOUS e
 *    Savy são recusadas antes de qualquer rede; na dúvida, não grava;
 *  - só INSERE: banner que não é desta ferramenta para tudo; repetir, rodar
 *    junto ou retomar depois de uma queda nunca duplica;
 *  - a chave de serviço só vai no cabeçalho do pedido à própria loja.
 *
 * Nenhuma rede real: a gestão e a loja são falsas, o cofre é de memória e os
 * arquivos vão para uma pasta temporária. Logos e dados inventados.
 */
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import sharp from "sharp";
import { desenharBanner } from "../scripts/frota/arte-do-banner.mjs";
import {
  bannerDaLoja,
  lerArgumentos,
  lerLogoDaLoja,
} from "../scripts/frota/banner-da-loja.mjs";
import { criarCofreMemoria } from "../scripts/frota/cofre-local.mjs";

// o leitor de logo usa o esbuild (processo auxiliar)
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const teste = (name, fn) => Deno.test({ name, fn, ...SEM_SANITIZAR });

const REF = "refdalojanovaaaaaaaa";
const SLUG = "base-um";
const DOMINIO = `${SLUG}.vercel.app`;
// montadas em pedaços: o secretlint barraria o literal, mesmo inventado
const SECRETA = ["sb", "secret", "CHAVE_SECRETA_FALSA_0123456789"].join("_");
const ACCESS = ["sbp", "oauth", "ACCESS_FALSO_0123456789abcdef"].join("_");
const AGORA = 1_800_000_000_000;
const LOJAS = {
  lojas: {
    loja: { ref: "cafkrminfnokvgjqtkle", classe: "legado" },
    "ikcous-publicada": { ref: "cafkrminfnokvgjqtkle", classe: "assinante" },
    savy: { ref: "gnjsrucsmjkajijrakzr", classe: "assinante" },
  },
};
const NOME = "Ateliê Exemplo & Cia";
const PRIMARIA = "#0F6B5C";
const DESTAQUE = "#F2B705";

// ─── logos inventadas ───────────────────────────────────────────────────────

const ROXO = [91, 10, 145];
const AMARELO_CLARO = [255, 242, 168];
const LARANJA = [214, 90, 20];

const svg = (largura, altura, miolo) =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${altura}">${miolo}</svg>`,
  );
/** Três blocos maciços numa faixa 3:1, fundo transparente. */
const faixa = (cor) =>
  svg(
    600,
    200,
    `<rect x="0" y="0" width="180" height="200" fill="${cor}"/><rect x="210" y="40" width="180" height="120" fill="${cor}"/><rect x="420" y="0" width="180" height="200" fill="${cor}"/>`,
  );
const LOGO_ESCURA = faixa("#5B0A91");
const LOGO_CLARA = faixa("#FFF2A8");
/** Quadrada, fundo BRANCO opaco com muita margem em volta do desenho. */
const LOGO_QUADRADA = svg(
  500,
  500,
  `<rect width="500" height="500" fill="#FFFFFF"/><circle cx="250" cy="250" r="100" fill="#D65A14"/>`,
);

const pasta = () => Deno.makeTempDir();
async function arquivo(nome, bytes) {
  const caminho = `${await pasta()}/${nome}`;
  await Deno.writeFile(caminho, bytes);
  return caminho;
}

// ─── leitura de pixels ──────────────────────────────────────────────────────

async function pixels(bytes) {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    largura: info.width,
    altura: info.height,
    em: (x, y) => {
      const i = (y * info.width + x) * 3;
      return [data[i], data[i + 1], data[i + 2]];
    },
  };
}
const perto = (a, b, folga = 14) =>
  a.every((canal, i) => Math.abs(canal - b[i]) <= folga);
function caixaDe(p, serve) {
  const longe = Number.POSITIVE_INFINITY;
  const c = { esquerda: longe, topo: longe, direita: -1, baixo: -1 };
  for (let y = 0; y < p.altura; y++) {
    for (let x = 0; x < p.largura; x++) {
      if (!serve(p.em(x, y))) continue;
      c.esquerda = Math.min(c.esquerda, x);
      c.direita = Math.max(c.direita, x);
      c.topo = Math.min(c.topo, y);
      c.baixo = Math.max(c.baixo, y);
    }
  }
  assert(c.direita >= 0, "a cor procurada não aparece na imagem");
  return {
    ...c,
    largura: c.direita - c.esquerda + 1,
    altura: c.baixo - c.topo + 1,
  };
}

async function artes(logoBytes, extra = {}) {
  const logo = await lerLogoDaLoja(await arquivo("logo.svg", logoBytes));
  return desenharBanner({
    logo,
    nome: NOME,
    primaria: PRIMARIA,
    destaque: DESTAQUE,
    ...extra,
  });
}

teste("as duas artes saem nas medidas da vitrine, em JPEG leve", async () => {
  const a = await artes(LOGO_ESCURA);
  for (const [bytes, largura, altura] of [
    [a.celular, 1200, 600],
    [a.computador, 1920, 480],
  ]) {
    const meta = await sharp(bytes).metadata();
    assertEquals(
      [meta.format, meta.width, meta.height],
      ["jpeg", largura, altura],
    );
    assert(bytes.length < 200_000, `${bytes.length} bytes`);
    assertEquals(meta.exif, undefined);
  }
});

teste("a logo entra inteira e sem distorção nas duas artes", async () => {
  const a = await artes(LOGO_ESCURA);
  for (const bytes of [a.celular, a.computador]) {
    const p = await pixels(bytes);
    const c = caixaDe(p, (cor) => perto(cor, ROXO));
    assert(Math.abs(c.largura / c.altura - 3) < 0.08, JSON.stringify(c));
    assert(c.esquerda > 40 && c.direita < p.largura - 40, JSON.stringify(c));
    assert(c.topo > 20 && c.baixo < p.altura - 40, JSON.stringify(c));
    // os três blocos estão lá: as duas pontas e o meio
    const meio = Math.round((c.topo + c.baixo) / 2);
    for (const fracao of [0.05, 0.5, 0.95]) {
      const x = Math.round(c.esquerda + c.largura * fracao);
      assert(perto(p.em(x, meio), ROXO), `${fracao}: ${p.em(x, meio)}`);
    }
  }
});

teste("a placa atrás da logo contrasta: escura, clara e quadrada", async () => {
  for (const [logo, cor, placa] of [
    [LOGO_ESCURA, ROXO, [255, 255, 255]],
    [LOGO_CLARA, AMARELO_CLARO, [24, 24, 27]],
    [LOGO_QUADRADA, LARANJA, [255, 255, 255]],
  ]) {
    const a = await artes(logo);
    for (const bytes of [a.celular, a.computador]) {
      const p = await pixels(bytes);
      const c = caixaDe(p, (x) => perto(x, cor));
      const y = Math.round((c.topo + c.baixo) / 2);
      for (const x of [c.esquerda - 14, c.direita + 14]) {
        assert(perto(p.em(x, y), placa), `${x},${y}: ${p.em(x, y)}`);
      }
      // o fundo da arte é a cor da loja
      assert(perto(p.em(4, p.altura - 4), [15, 107, 92], 30), `${p.em(4, 4)}`);
    }
  }
});

teste("a margem branca sobrando da logo quadrada não a encolhe", async () => {
  const a = await artes(LOGO_QUADRADA);
  const p = await pixels(a.celular);
  const c = caixaDe(p, (cor) => perto(cor, LARANJA));
  assert(c.altura >= 200, `o desenho saiu com ${c.altura}px`);
  assert(Math.abs(c.largura / c.altura - 1) < 0.05, JSON.stringify(c));
});

teste(
  "o texto contrasta com a cor da loja e fica fora das bolinhas",
  async () => {
    const claro = [255, 255, 255];
    // cor escura: texto branco (a placa desta logo é escura, então o branco é texto)
    const escura = await pixels((await artes(LOGO_CLARA)).celular);
    const t = caixaDe(escura, (c) => perto(c, claro, 8));
    assert(t.baixo <= 540, `texto na faixa das bolinhas: ${t.baixo}`);
    assert(t.esquerda >= 60 && t.direita <= 1140, JSON.stringify(t));
    // cor clara: texto preto
    const clara = await pixels(
      (await artes(LOGO_ESCURA, { primaria: "#F4E9D8" })).celular,
    );
    const preto = caixaDe(clara, (c) => perto(c, [0, 0, 0], 24));
    assert(preto.baixo <= 540, JSON.stringify(preto));
  },
);

teste("nome comprido cabe; --sem-nome tira o nome da arte", async () => {
  const comprido = "Casa Inventada das Roupas e Acessórios da Esquina Feliz";
  const a = await artes(LOGO_CLARA, { nome: comprido });
  for (const bytes of [a.celular, a.computador]) {
    const p = await pixels(bytes);
    const t = caixaDe(p, (c) => perto(c, [255, 255, 255], 8));
    assert(t.esquerda >= 40 && t.direita <= p.largura - 40, JSON.stringify(t));
    assert(t.topo >= 16 && t.baixo <= p.altura - 24, JSON.stringify(t));
  }
  const com = await artes(LOGO_CLARA);
  const sem = await artes(LOGO_CLARA, { semNome: true });
  assertNotEquals(com.celular, sem.celular);
  assertNotEquals(com.computador, sem.computador);
});

teste("o mesmo pedido gera os mesmos bytes", async () => {
  const a = await artes(LOGO_ESCURA);
  const b = await artes(LOGO_ESCURA);
  assertEquals(a.celular, b.celular);
  assertEquals(a.computador, b.computador);
});

teste("lê PNG, JPEG, SVG e WebP; o resto é recusado", async () => {
  const png = await sharp(LOGO_QUADRADA).png().toBuffer();
  const jpg = await sharp(LOGO_QUADRADA).jpeg().toBuffer();
  const webp = await sharp(LOGO_QUADRADA).webp().toBuffer();
  for (const [nome, bytes] of [
    ["l.png", png],
    ["l.jpg", jpg],
    ["l.svg", LOGO_QUADRADA],
    ["l.webp", webp],
  ]) {
    const logo = await lerLogoDaLoja(await arquivo(nome, bytes));
    assert(logo.width > 0 && logo.height > 0, nome);
    assertEquals((await sharp(logo.data).metadata()).format, "png", nome);
  }
  const gif = await sharp(LOGO_QUADRADA).gif().toBuffer();
  for (const ruim of [gif, new TextEncoder().encode("isto não é imagem")]) {
    let erro = null;
    try {
      await lerLogoDaLoja(await arquivo("l.png", ruim));
    } catch (e) {
      erro = e;
    }
    assert(erro, "devia recusar");
  }
});

teste("logo toda transparente é recusada", async () => {
  let erro = null;
  try {
    await artes(svg(100, 100, ""));
  } catch (e) {
    erro = e;
  }
  assert(erro);
});

// ─── o comando ──────────────────────────────────────────────────────────────

teste("os argumentos: obrigatórios, e o desconhecido não volta à tela", () => {
  const base = [
    "--loja",
    SLUG,
    "--ref",
    REF,
    "--logo",
    "x.png",
    "--nome",
    NOME,
    "--primaria",
    PRIMARIA,
  ];
  assertEquals(lerArgumentos(base).aplicar, false);
  assertEquals(lerArgumentos([...base, "--aplicar"]).aplicar, true);
  assertEquals(lerArgumentos([...base, "--sem-nome"]).semNome, true);
  for (let i = 0; i < base.length; i += 2) {
    const falta = base.filter((_, j) => j !== i && j !== i + 1);
    assertThrows(() => lerArgumentos(falta), Error, base[i]);
  }
  const erro = assertThrows(() => lerArgumentos([...base, SECRETA]), Error);
  assert(!erro.message.includes(SECRETA));
  assertThrows(() => lerArgumentos([...base, "--destaque", "azul"]), Error);
});

const resposta = (status, corpo) =>
  new Response(corpo === undefined ? null : JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

function supabaseFalso(o = {}) {
  const s = {
    chamadas: [],
    banners: structuredClone(o.banners ?? []),
    balde: new Map(),
  };
  s.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = init.method ?? "GET";
    const h = Object.fromEntries(new Headers(init.headers ?? {}).entries());
    const corpo = typeof init.body === "string" ? init.body : "";
    const chamada = { host: u.host, u, metodo, url: String(url), h, corpo };
    s.chamadas.push(chamada);
    const forcada = o.falhar?.(chamada);
    if (forcada) return forcada;
    if (u.host === "api.supabase.com") {
      if (u.pathname === "/v1/oauth/token") {
        return resposta(200, {
          access_token: ACCESS,
          refresh_token: "refresh-FALSO-dois-0123456789",
          expires_in: 86400,
        });
      }
      if (h.authorization !== `Bearer ${ACCESS}`) return resposta(401, {});
      if (u.pathname === `/v1/projects/${REF}/api-keys`) {
        return resposta(200, [
          { name: "default", type: "secret", api_key: SECRETA },
        ]);
      }
      if (u.pathname === `/v1/projects/${REF}/database/query`) {
        const { query } = JSON.parse(corpo);
        if (query.includes("FROM public.ikcous_reserva_entrega")) {
          return resposta(201, o.reserva ?? []);
        }
        return resposta(201, [
          {
            leitura_filtrada: false,
            contas: 0,
            donos: 0,
            dominio_publico: DOMINIO,
            tem_reserva: o.reserva !== undefined,
            tem_arte_do_computador: true,
            banners: structuredClone(s.banners),
            ...o.linha,
          },
        ]);
      }
      return resposta(404, {});
    }
    if (u.host !== `${REF}.supabase.co`) return resposta(404, {});
    const publico = "/storage/v1/object/public/banners/";
    if (u.pathname.startsWith(publico) && metodo === "HEAD") {
      return resposta(
        s.balde.has(u.pathname.slice(publico.length)) ? 200 : 400,
      );
    }
    if (h.apikey !== SECRETA) return resposta(401, {});
    const envio = "/storage/v1/object/banners/";
    if (u.pathname.startsWith(envio) && metodo === "POST") {
      const nome = u.pathname.slice(envio.length);
      if (s.balde.has(nome)) {
        return resposta(400, { statusCode: "409", error: "Duplicate" });
      }
      s.balde.set(
        nome,
        new Uint8Array(await new Response(init.body).arrayBuffer()),
      );
      return resposta(200, { Key: nome });
    }
    if (u.pathname === "/rest/v1/banners" && metodo === "POST") {
      const linha = JSON.parse(corpo);
      if (s.banners.some((b) => b.id === linha.id)) {
        return resposta(409, { code: "23505" });
      }
      s.banners.push(linha);
      return resposta(201, [linha]);
    }
    return resposta(404, {});
  };
  return s;
}

async function montar(o = {}) {
  const s = supabaseFalso(o);
  const cofre = criarCofreMemoria();
  await cofre.gravar(
    "org-ikcous-lojas",
    JSON.stringify({
      versao: 1,
      clientId: "cliente-falso",
      clientSecret: "segredo-do-app-falso",
      redirectUri: "https://gestao.exemplo.test/autorizado",
      refresh: "refresh-FALSO-um-0123456789",
    }),
  );
  const logo = await arquivo("logo.svg", o.logo ?? LOGO_ESCURA);
  const tela = [];
  const deps = {
    fetch: s.fetch,
    cofre,
    agora: () => AGORA,
    lojasBrutas: o.lojasBrutas ?? (() => structuredClone(LOJAS)),
    out: (linha) => tela.push(linha),
  };
  const rodar = async (pedido = {}) => {
    const r = await bannerDaLoja(
      {
        loja: SLUG,
        ref: REF,
        logo,
        nome: NOME,
        primaria: PRIMARIA,
        destaque: DESTAQUE,
        ...pedido,
      },
      deps,
    );
    tela.push(`${r.veredito}: ${r.mensagem}`);
    return r;
  };
  return { s, tela, rodar, logo };
}

const daLoja = (s) => s.chamadas.filter((c) => c.host === `${REF}.supabase.co`);
const pediuChave = (s) => s.chamadas.some((c) => c.url.includes("api-keys"));
const gravacoes = (s) => daLoja(s).filter((c) => c.metodo !== "HEAD");

teste("ensaio: lê só, não pede a chave e não escreve nada", async () => {
  const m = await montar();
  const previa = await pasta();
  const r = await m.rodar({ previa });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertStringIncludes(r.mensagem, "ensaio");
  assert(!pediuChave(m.s));
  assertEquals(daLoja(m.s), []);
  for (const c of m.s.chamadas.filter((c) => c.url.includes("database"))) {
    assertEquals(JSON.parse(c.corpo).read_only, true);
  }
  for (const [nome, largura] of [
    ["banner-celular.jpg", 1200],
    ["banner-computador.jpg", 1920],
  ]) {
    const meta = await sharp(
      await Deno.readFile(`${previa}/${nome}`),
    ).metadata();
    assertEquals(meta.width, largura);
  }
});

teste("--aplicar envia as duas artes e insere uma linha só", async () => {
  const m = await montar();
  const r = await m.rodar({ aplicar: true });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(m.s.banners.length, 1);
  const [linha] = m.s.banners;
  const prefixo = `https://${REF}.supabase.co/storage/v1/object/public/banners/`;
  const nomes = [linha.image_url, linha.desktop_image_url].map((url) => {
    assert(url.startsWith(prefixo), url);
    return url.slice(prefixo.length);
  });
  assertEquals([...m.s.balde.keys()].sort(), [...nomes].sort());
  assertEquals((await sharp(m.s.balde.get(nomes[0])).metadata()).width, 1200);
  assertEquals((await sharp(m.s.balde.get(nomes[1])).metadata()).width, 1920);
  const { id, image_url: _celular, desktop_image_url: _pc, ...resto } = linha;
  assert(/^[0-9a-f-]{36}$/.test(id), id);
  assertEquals(resto, {
    title: NOME,
    subtitle: "",
    link: null,
    position: "home_top",
    active: true,
    order: 1,
    template_type: "default",
    show_text_overlay: false,
    button_text: "",
    badge_text: "",
    start_date: null,
    end_date: null,
  });
  // só escreve no balde banners e na tabela banners, sem sobrescrever
  for (const c of gravacoes(m.s)) {
    assertEquals(c.metodo, "POST");
    assert(
      c.u.pathname === "/rest/v1/banners" ||
        c.u.pathname.startsWith("/storage/v1/object/banners/"),
      c.url,
    );
    if (c.u.pathname.startsWith("/storage/")) {
      assertEquals(c.h["x-upsert"], "false");
    }
  }
  // o original da lojista nunca vai para o balde
  const original = await Deno.readFile(m.logo);
  for (const bytes of m.s.balde.values()) assertNotEquals(bytes, original);
});

teste("a chave de serviço nunca aparece em tela nem em URL", async () => {
  const m = await montar({
    falhar: (c) =>
      c.u.pathname === "/rest/v1/banners"
        ? resposta(400, { code: "23502", message: SECRETA })
        : null,
  });
  const r = await m.rodar({ aplicar: true });
  assert(r.veredito !== "SIM", r.mensagem);
  assert(!m.tela.join("\n").includes(SECRETA));
  assert(!JSON.stringify(r).includes(SECRETA));
  for (const c of m.s.chamadas) {
    assert(!c.url.includes(SECRETA) && !c.corpo.includes(SECRETA));
  }
});

teste("rodar de novo não duplica nem escreve", async () => {
  const m = await montar();
  await m.rodar({ aplicar: true });
  m.s.chamadas.length = 0;
  const r = await m.rodar({ aplicar: true });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertStringIncludes(r.mensagem, "já está");
  assertEquals(m.s.banners.length, 1);
  assertEquals(daLoja(m.s), []);
  assert(!pediuChave(m.s));
});

teste("queda entre o envio e a linha: a 2ª rodada completa", async () => {
  let caiu = false;
  const m = await montar({
    falhar: (c) => {
      if (c.u.pathname !== "/rest/v1/banners" || caiu) return null;
      caiu = true;
      return resposta(500, {});
    },
  });
  const um = await m.rodar({ aplicar: true });
  assertEquals(um.veredito, "INCERTO", um.mensagem);
  assertEquals(m.s.balde.size, 2);
  assertEquals(m.s.banners.length, 0);
  const dois = await m.rodar({ aplicar: true });
  assertEquals(dois.veredito, "SIM", dois.mensagem);
  assertEquals(m.s.balde.size, 2);
  assertEquals(m.s.banners.length, 1);
});

teste("duas rodadas ao mesmo tempo deixam um banner só", async () => {
  const m = await montar();
  const r = await Promise.all([
    m.rodar({ aplicar: true }),
    m.rodar({ aplicar: true }),
  ]);
  assertEquals(m.s.banners.length, 1);
  assert(
    r.some((x) => x.veredito === "SIM"),
    JSON.stringify(r),
  );
  // Se as duas se cruzam no cofre, a segunda é recusada pela trava sem gravar
  // nada: é recusa certa. Qualquer outro "NÃO" continua reprovando.
  assert(
    r.every(
      (x) => x.veredito !== "NÃO" || x.mensagem.includes("CofreTravado"),
    ),
    JSON.stringify(r),
  );
});

teste("arte que não ficou no balde não vira banner", async () => {
  const m = await montar({
    falhar: (c) => (c.metodo === "HEAD" ? resposta(400) : null),
  });
  const r = await m.rodar({ aplicar: true });
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertEquals(m.s.banners, []);
});

const naoGrava = async (m, veredito, trecho) => {
  const r = await m.rodar({ aplicar: true });
  assertEquals(r.veredito, veredito, r.mensagem);
  if (trecho) assertStringIncludes(r.mensagem, trecho);
  assertEquals(gravacoes(m.s), []);
  assert(!pediuChave(m.s), "pediu a chave de uma loja recusada");
};

teste("banner de outro para tudo", async () => {
  const outro = { id: "11111111-1111-4111-8111-111111111111", image_url: "x" };
  const m = await montar({ banners: [outro] });
  await naoGrava(m, "NÃO", "não criou");
  assertEquals(m.s.banners, [outro]);
});

teste("o banner desta ferramenta com outra arte não é trocado", async () => {
  const m = await montar();
  await m.rodar({ aplicar: true });
  const antes = structuredClone(m.s.banners);
  m.s.chamadas.length = 0;
  await naoGrava(
    { ...m, rodar: () => m.rodar({ aplicar: true, primaria: "#7A1030" }) },
    "NÃO",
    "outra arte",
  );
  assertEquals(m.s.banners, antes);
});

teste("loja com conta, com dona ou já entregue é recusada", async () => {
  await naoGrava(await montar({ linha: { contas: 1 } }), "NÃO", "conta");
  await naoGrava(await montar({ linha: { donos: 1 } }), "NÃO", "dona");
  await naoGrava(
    await montar({ reserva: [{ ref: REF, pronta: true }] }),
    "NÃO",
    "entregue",
  );
  const preparando = await montar({ reserva: [{ ref: REF, pronta: false }] });
  assertEquals((await preparando.rodar({ aplicar: true })).veredito, "SIM");
});

teste("na dúvida sobre a loja, não grava", async () => {
  for (const linha of [
    { leitura_filtrada: true },
    { contas: null },
    { donos: "0" },
    { banners: null },
    { tem_reserva: null },
  ]) {
    await naoGrava(await montar({ linha }), "INCERTO");
  }
  const caida = await montar({
    falhar: (c) =>
      c.url.includes("database/query") ? resposta(500, {}) : null,
  });
  const r = await caida.rodar({ aplicar: true });
  assert(r.veredito !== "SIM", r.mensagem);
  assertEquals(gravacoes(caida.s), []);
});

teste("endereço de outra loja ou banco sem a coluna: recusa", async () => {
  await naoGrava(
    await montar({ linha: { dominio_publico: "outra.vercel.app" } }),
    "NÃO",
    DOMINIO,
  );
  await naoGrava(
    await montar({ linha: { tem_arte_do_computador: false } }),
    "NÃO",
    "computador",
  );
});

teste("IKCOUS e Savy são recusadas antes de qualquer rede", async () => {
  for (const ref of ["cafkrminfnokvgjqtkle", "gnjsrucsmjkajijrakzr"]) {
    const m = await montar();
    const r = await m.rodar({ ref, aplicar: true });
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertEquals(m.s.chamadas, []);
  }
  const semLista = await montar({
    lojasBrutas: () => {
      throw new Error("sem arquivo");
    },
  });
  const r = await semLista.rodar({ aplicar: true });
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertEquals(semLista.s.chamadas, []);
});

teste("logo ruim para antes de qualquer rede", async () => {
  const m = await montar({ logo: new TextEncoder().encode("não é imagem") });
  const r = await m.rodar({ aplicar: true });
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(m.s.chamadas, []);
});
