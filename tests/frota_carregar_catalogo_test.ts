// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes do próprio arquivo. */
/**
 * O comando que grava o catálogo na loja (scripts/frota/carregar-catalogo.mjs).
 * O que este arquivo trava:
 *  - ensaio é o padrão e não escreve nada (nem lê a chave de serviço);
 *  - pedido e produto do painel só passam em loja com a reserva de entrega
 *    pronta, e o item de mesmo nome não é duplicado;
 *  - gravar exige a assinatura aprovada; loja com pedido, loja que já existe
 *    (IKCOUS, Savy) ou lista de outra loja param antes de escrever;
 *  - a chave de serviço só vai no cabeçalho do pedido à própria loja: nunca na
 *    saída nem no resultado;
 *  - preço 0 nunca chega a gravar;
 *  - só escreve em produtos, product_variants, categorias e no balde products;
 *  - para no primeiro erro, diz o que gravou, e repetir não duplica.
 *
 * Nenhuma rede real: a gestão e a loja são falsas, o cofre é de memória e os
 * arquivos vão para uma pasta temporária. Dados inventados.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  carregarCatalogo,
  exigirPrecos,
  lerArgumentos,
} from "../scripts/frota/carregar-catalogo.mjs";
import { criarCofreMemoria } from "../scripts/frota/cofre-local.mjs";
import {
  nomeMarcado,
  nomesDasCopias,
} from "../src/lib/piramide-da-foto-nomes.ts";

const REF = "refdalojanovaaaaaaaa";
// montadas em pedaços: o secretlint barraria o literal, mesmo inventado
const SECRETA = ["sb", "secret", "CHAVE_SECRETA_FALSA_0123456789"].join("_");
const ACCESS = ["sbp", "oauth", "ACCESS_FALSO_0123456789abcdef"].join("_");
const AGORA = 1_800_000_000_000;
const LOJAS = {
  lojas: {
    loja: { ref: "cafkrminfnokvgjqtkle", classe: "legado" },
    "ikcous-publicada": {
      ref: "cafkrminfnokvgjqtkle",
      classe: "assinante",
    },
    savy: { ref: "gnjsrucsmjkajijrakzr", classe: "assinante" },
  },
};

const LISTA = () => ({
  ref: REF,
  produtos: [
    {
      numero: 1,
      nome: "Vestido Exemplo",
      categoria: "Vestidos",
      preco: "49,90",
      fotos: ["fotos/a.jpg"],
      variacoes: [{ nome: "Tamanho", valor: "P", estoque: 2 }],
    },
    { numero: 2, nome: "Blusa Exemplo", preco: "30", estoque: 4 },
    { numero: 3, nome: "Brinde", preco: "0", estoque: 1 },
    {
      numero: 4,
      nome: "Saia",
      preco: "20",
      variacoes: [{ nome: "Tamanho", valor: "M", estoque: 1, preco: "0" }],
    },
  ],
});

const resposta = (status, corpo) =>
  new Response(corpo === undefined ? null : JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A gestão e a loja falsas. `s.db` é o banco; `s.balde`, o Storage. */
function supabaseFalso(o = {}) {
  const s = {
    db: { produtos: [], product_variants: [], categorias: [] },
    balde: new Set(),
    chamadas: [],
    temPedido: o.temPedido === true,
    /** linhas de ikcous_reserva_entrega; null = a tabela não existe */
    reserva: o.reserva ?? null,
    falhar: o.falhar ?? (() => null),
  };
  s.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = init.method ?? "GET";
    const h = Object.fromEntries(
      Object.entries(init.headers ?? {}).map(([k, v]) => [
        k.toLowerCase(),
        String(v),
      ]),
    );
    const corpo = typeof init.body === "string" ? init.body : "";
    const chamada = { host: u.host, metodo, url: String(url), h, corpo };
    s.chamadas.push(chamada);
    const forcada = s.falhar(chamada, s);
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
          // tabela ausente: o Postgres recusa a consulta inteira
          return s.reserva === null
            ? resposta(400, { message: "relation does not exist" })
            : resposta(201, structuredClone(s.reserva));
        }
        return resposta(201, [
          {
            leitura_filtrada: o.leituraFiltrada === true,
            tem_pedido: s.temPedido,
            tem_reserva: s.reserva !== null,
            nome_da_loja: "Loja de Mentira",
            dominio: "loja-de-mentira.exemplo.test",
            produtos: structuredClone(s.db.produtos),
            variacoes: structuredClone(s.db.product_variants),
            categorias: structuredClone(s.db.categorias),
          },
        ]);
      }
      return resposta(404, {});
    }
    if (u.host !== `${REF}.supabase.co`) return resposta(404, {});
    if (u.pathname.startsWith("/storage/v1/object/public/products/")) {
      const nome = u.pathname.split("/").pop();
      return new Response(null, { status: s.balde.has(nome) ? 200 : 400 });
    }
    if (h.apikey !== SECRETA) return resposta(401, {});
    if (u.pathname.startsWith("/storage/v1/object/products/")) {
      const nome = u.pathname.split("/").pop();
      if (s.balde.has(nome)) {
        return resposta(400, { statusCode: "409", error: "Duplicate" });
      }
      s.balde.add(nome);
      return resposta(200, { Key: `products/${nome}` });
    }
    const tabela = u.pathname.replace("/rest/v1/", "");
    const linhas = s.db[tabela];
    if (!linhas) return resposta(404, {});
    const id = u.searchParams.get("id")?.replace("eq.", "");
    if (metodo === "POST") {
      const linha = JSON.parse(corpo);
      if (linhas.some((l) => l.id === linha.id)) {
        return resposta(409, { code: "23505" });
      }
      linhas.push({ deleted_at: null, ...linha });
      return resposta(201, [linha]);
    }
    if (metodo === "PATCH") {
      const alvo = linhas.filter((l) => l.id === id && l.ativo === false);
      for (const l of alvo) Object.assign(l, JSON.parse(corpo));
      return resposta(200, alvo);
    }
    const produto = u.searchParams.get("product_id")?.replace("eq.", "");
    return resposta(
      200,
      linhas.filter((l) => l.product_id === produto && l.active),
    );
  };
  return s;
}

const fotoFalsa = async (_bytes, { base }) => {
  const original = nomeMarcado(base, "w", "jpg");
  return {
    original,
    arquivos: [...nomesDasCopias(original), original].map((nome) => ({
      nome,
      tipo: nome === original ? "image/jpeg" : "image/webp",
      bytes: new Uint8Array([1, 2, 3]),
    })),
  };
};

async function montar(o = {}) {
  const pasta = await Deno.makeTempDir();
  await Deno.mkdir(`${pasta}/fotos`);
  await Deno.writeFile(`${pasta}/fotos/a.jpg`, new Uint8Array([9, 9, 9]));
  const arquivo = `${pasta}/lista.json`;
  await Deno.writeTextFile(arquivo, JSON.stringify(o.lista ?? LISTA()));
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
  const saida = [];
  const deps = {
    fetch: s.fetch,
    cofre,
    agora: () => AGORA,
    lojasBrutas: () => structuredClone(o.lojas ?? LOJAS),
    prepararFoto: o.prepararFoto ?? fotoFalsa,
    out: (linha) => saida.push(linha),
  };
  const rodar = (pedido = {}) =>
    carregarCatalogo({ lista: arquivo, ref: REF, ...pedido }, deps);
  /** a assinatura que o ensaio mostra */
  const assinatura = async () => {
    const r = await rodar();
    assertEquals(r.veredito, "SIM", r.mensagem);
    s.chamadas.length = 0;
    saida.length = 0;
    return r.assinatura;
  };
  const gravar = async () =>
    rodar({ gravar: true, assinatura: await assinatura() });
  return { pasta, arquivo, s, saida, rodar, assinatura, gravar };
}

const daLoja = (s) => s.chamadas.filter((c) => c.host === `${REF}.supabase.co`);
const escritas = (s) =>
  daLoja(s).filter((c) => !["GET", "HEAD"].includes(c.metodo));
const pediuChave = (s) => s.chamadas.some((c) => c.url.includes("api-keys"));

Deno.test("ensaio (o padrão) não grava nada e não lê a chave", async () => {
  const t = await montar();
  const r = await t.rodar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s));
  const consulta = t.s.chamadas.find((c) => c.url.includes("database/query"));
  assertEquals(JSON.parse(consulta.corpo).read_only, true);
  const texto = t.saida.join("\n");
  assertStringIncludes(texto, "Loja de Mentira");
  assertStringIncludes(texto, REF);
  assertStringIncludes(texto, r.assinatura);
  assertStringIncludes(texto, "FALTAM PREÇOS");
  assertStringIncludes(texto, "Brinde");
  assertStringIncludes(texto, "FALTA peso");
  assertStringIncludes(r.mensagem, "nada foi gravado");
});

Deno.test("gravar: foto, produto desligado, grade e só então liga", async () => {
  const t = await montar();
  const r = await t.gravar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(
    t.s.db.produtos.map((p) => [p.nome, p.preco_venda, p.ativo]),
    [
      ["Vestido Exemplo", 49.9, true],
      ["Blusa Exemplo", 30, true],
    ],
  );
  assertEquals(t.s.db.categorias.length, 1);
  assertEquals(t.s.db.product_variants.length, 1);
  assertEquals(t.s.balde.size, 4);
  const passos = escritas(t.s).map((c) =>
    c.url.includes("/storage/")
      ? "foto"
      : `${c.metodo} ${new URL(c.url).pathname.split("/").pop()}`,
  );
  assertEquals(passos, [
    "POST categorias",
    "foto",
    "foto",
    "foto",
    "foto",
    "POST produtos",
    "POST product_variants",
    "PATCH produtos",
    "POST produtos",
    "PATCH produtos",
  ]);
  for (const c of escritas(t.s)) {
    const caminho = new URL(c.url).pathname;
    assert(
      /^\/rest\/v1\/(produtos|product_variants|categorias)$/.test(caminho) ||
        caminho.startsWith("/storage/v1/object/products/"),
      caminho,
    );
    assertEquals(c.h.authorization, undefined, "a secreta só vai no apikey");
  }
});

Deno.test("preço 0 nunca chega a gravar", async () => {
  const t = await montar();
  await t.gravar();
  const corpos = escritas(t.s)
    .filter((c) => c.metodo === "POST" && c.url.includes("/rest/v1/"))
    .map((c) => JSON.parse(c.corpo));
  for (const linha of corpos) {
    if ("preco_venda" in linha) assert(linha.preco_venda > 0, linha.nome);
    if ("price_override" in linha) {
      assert(linha.price_override === null || linha.price_override > 0);
    }
  }
  assert(corpos.every((l) => !["Brinde", "Saia"].includes(l.nome)));
  // a última trava, caso um plano com preço 0 chegasse até aqui
  for (const operacoes of [
    [{ tipo: "produto", linha: { preco_venda: 0 } }],
    [{ tipo: "produto", linha: { preco_venda: null } }],
    [{ tipo: "variacao", linha: { price_override: 0 } }],
  ]) {
    assertThrows(() => exigirPrecos(operacoes));
  }
  exigirPrecos([{ tipo: "variacao", linha: { price_override: null } }]);
});

Deno.test("gravar sem assinatura ou com outra assinatura: nada", async () => {
  const t = await montar();
  for (const pedido of [
    { gravar: true },
    { gravar: true, assinatura: "0".repeat(64) },
  ]) {
    const r = await t.rodar(pedido);
    assertEquals(r.veredito, "NÃO", r.mensagem);
  }
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s));
});

Deno.test("foto trocada depois da aprovação: recusa", async () => {
  const t = await montar();
  const aprovada = await t.assinatura();
  await Deno.writeFile(`${t.pasta}/fotos/a.jpg`, new Uint8Array([1]));
  const r = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(r.veredito, "NÃO");
  assertEquals(escritas(t.s), []);
});

Deno.test("loja com pedido recusa", async () => {
  const t = await montar();
  const aprovada = await t.assinatura();
  t.s.temPedido = true;
  const r = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "pedido");
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s));
});

Deno.test("leitura filtrada pela segurança do banco não vale como prova", async () => {
  const t = await montar({ leituraFiltrada: true });
  const r = await t.rodar();
  assertEquals(r.veredito, "INCERTO");
  assertEquals(daLoja(t.s), []);
});

Deno.test("lojas que já existem e lista de outra loja: nem a rede é tocada", async () => {
  for (const ref of ["cafkrminfnokvgjqtkle", "gnjsrucsmjkajijrakzr"]) {
    const t = await montar({ lista: { ...LISTA(), ref } });
    const r = await t.rodar({ ref, gravar: true, assinatura: "0".repeat(64) });
    assertEquals(r.veredito, "NÃO");
    assertStringIncludes(r.mensagem, "já existe");
    assertEquals(t.s.chamadas, []);
  }
  const outra = await montar();
  const r = await outra.rodar({ ref: "outralojaaaaaaaaaaaa" });
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "--ref");
  assertEquals(outra.s.chamadas, []);
  // sem conseguir ler quais são, também não segue
  const cego = await montar({ lojas: { lojas: {} } });
  assertEquals((await cego.rodar()).veredito, "INCERTO");
  assertEquals(cego.s.chamadas, []);
});

Deno.test("a chave não aparece na saída, nem quando dá erro", async () => {
  const casos = [
    {},
    { falhar: (c) => (c.metodo === "PATCH" ? resposta(500, {}) : null) },
    {
      falhar: (c) =>
        c.metodo === "POST" && c.url.includes("/rest/v1/produtos")
          ? resposta(400, { code: "23514", message: `eco ${SECRETA}` })
          : null,
    },
    {
      falhar: (c) => {
        if (c.url.includes("/storage/v1/object/products/")) {
          throw new Error(`falha de rede com ${c.h.apikey}`);
        }
        return null;
      },
    },
  ];
  for (const caso of casos) {
    const t = await montar(caso);
    const doConsole = [];
    const { log, error, warn } = console;
    console.log =
      console.error =
      console.warn =
        (...a) => doConsole.push(a.join(" "));
    let r;
    try {
      r = await t.gravar();
    } finally {
      Object.assign(console, { log, error, warn });
    }
    const tudo = [JSON.stringify(r), ...t.saida, ...doConsole].join("\n");
    for (const segredo of [SECRETA, ACCESS, "CHAVE_SECRETA"]) {
      assert(!tudo.includes(segredo), `vazou: ${segredo}`);
    }
    for (const c of t.s.chamadas) assert(!c.url.includes(SECRETA));
  }
});

Deno.test("para no primeiro erro, diz o que gravou; repetir termina sem duplicar", async () => {
  let falhas = 1;
  const t = await montar({
    falhar: (c) =>
      c.metodo === "POST" &&
      c.url.includes("/rest/v1/product_variants") &&
      falhas-- > 0
        ? resposta(500, {})
        : null,
  });
  const aprovada = await t.assinatura();
  const r = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(r.veredito, "INCERTO", r.mensagem);
  assertEquals(escritas(t.s).at(-1).url.endsWith("product_variants"), true);
  assertStringIncludes(r.gravados.join(" | "), "produto nº 1");
  assertStringIncludes(r.mensagem, "produto nº 1");
  assertEquals(t.s.db.produtos[0].ativo, false, "sem grade não liga");
  assertStringIncludes(r.mensagem, "--ligar-desligados");

  // sem o pedido: o que ficou desligado não é tocado; o resto entra e liga
  t.s.chamadas.length = 0;
  const sem = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(sem.veredito, "SIM", sem.mensagem);
  assertEquals(
    t.s.db.produtos.map((p) => p.ativo),
    [false, true],
  );
  assertEquals(t.s.db.product_variants.length, 0);
  assert(!escritas(t.s).some((c) => c.url.includes(t.s.db.produtos[0].id)));
  assertStringIncludes(sem.mensagem, "DESLIGADO");

  const de_novo = await t.rodar({
    gravar: true,
    assinatura: aprovada,
    ligarDesligados: [1],
  });
  assertEquals(de_novo.veredito, "SIM", de_novo.mensagem);
  assertEquals(t.s.db.produtos.length, 2);
  assertEquals(t.s.db.product_variants.length, 1);
  assert(t.s.db.produtos.every((p) => p.ativo));

  t.s.chamadas.length = 0;
  const terceira = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(terceira.veredito, "SIM");
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s), "nada a gravar: nem lê a chave");
});

Deno.test("produto que a lojista desligou só volta com --ligar-desligados", async () => {
  const t = await montar();
  const aprovada = await t.assinatura();
  await t.rodar({ gravar: true, assinatura: aprovada });
  t.s.db.produtos[0].ativo = false;
  const aviso =
    "continua DESLIGADO; se foi uma carga interrompida, rode com --ligar-desligados 1";

  for (const pedido of [{}, { gravar: true, assinatura: aprovada }]) {
    t.s.chamadas.length = 0;
    t.saida.length = 0;
    const r = await t.rodar(pedido);
    assertEquals(r.veredito, "SIM", r.mensagem);
    assertStringIncludes(t.saida.join("\n"), `Vestido Exemplo ${aviso}`);
    assertEquals(daLoja(t.s), []);
    assert(!pediuChave(t.s));
    assertEquals(t.s.db.produtos[0].ativo, false);
  }

  t.saida.length = 0;
  const ensaio = await t.rodar({ ligarDesligados: [1] });
  assertStringIncludes(t.saida.join("\n"), "vai LIGAR");
  assertStringIncludes(ensaio.mensagem, "--ligar-desligados 1 --gravar");
  assertEquals(t.s.db.produtos[0].ativo, false);

  const r = await t.rodar({
    gravar: true,
    assinatura: aprovada,
    ligarDesligados: [1],
  });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(t.s.db.produtos[0].ativo, true);
});

Deno.test("não liga produto sem foto ou grade confirmadas", async () => {
  for (const falhar of [
    (c) => (c.metodo === "HEAD" ? new Response(null, { status: 404 }) : null),
    (c) =>
      c.metodo === "GET" && c.url.includes("/rest/v1/product_variants")
        ? resposta(200, [])
        : null,
  ]) {
    const t = await montar({ falhar });
    const r = await t.gravar();
    assert(r.veredito !== "SIM", r.mensagem);
    assert(!t.s.chamadas.some((c) => c.metodo === "PATCH"));
    assertEquals(t.s.db.produtos[0].ativo, false);
  }
});

Deno.test("foto que não abre para antes de escrever qualquer coisa", async () => {
  const t = await montar({
    prepararFoto: async () => {
      const e = new Error("não consegui abrir a foto fotos/a.jpg (HEIC)");
      e.name = "ErroDaFoto";
      throw e;
    },
  });
  const r = await t.rodar();
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "HEIC");
  assertEquals(daLoja(t.s), []);
});

Deno.test("queda depois das fotos: repetir aceita as que já estão no balde", async () => {
  let falhas = 1;
  const t = await montar({
    falhar: (c) =>
      c.metodo === "POST" && c.url.endsWith("/rest/v1/produtos") && falhas-- > 0
        ? resposta(500, {})
        : null,
  });
  const aprovada = await t.assinatura();
  await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals([t.s.balde.size, t.s.db.produtos.length], [4, 0]);
  const r = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals([t.s.balde.size, t.s.db.produtos.length], [4, 2]);
  assertEquals(t.s.db.categorias.length, 1);
});

Deno.test("a segunda foto não abre na hora de gravar: nada é escrito", async () => {
  const lista = LISTA();
  lista.produtos[1].fotos = ["fotos/b.jpg"];
  let quebrar = false;
  let abertas = 0;
  const t = await montar({
    lista,
    prepararFoto: async (bytes, opcoes) => {
      if (quebrar && ++abertas === 2) {
        const e = new Error("não consegui abrir a foto fotos/b.jpg");
        e.name = "ErroDaFoto";
        throw e;
      }
      return fotoFalsa(bytes, opcoes);
    },
  });
  await Deno.writeFile(`${t.pasta}/fotos/b.jpg`, new Uint8Array([8]));
  const aprovada = await t.assinatura();
  quebrar = true;
  const r = await t.rodar({ gravar: true, assinatura: aprovada });
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(daLoja(t.s), []);
});

Deno.test("loja só com a chave antiga (JWT): vai nos dois cabeçalhos", async () => {
  const jwt = [
    "eyJSERVICE_ROLE_FALSA",
    "corpo_FALSO_abc",
    "assinatura_FALSA",
  ].join(".");
  const t = await montar({
    falhar: (c) =>
      c.url.includes("api-keys")
        ? resposta(200, [
            { name: "service_role", type: "legacy", api_key: jwt },
          ])
        : null,
  });
  const r = await t.gravar();
  // a loja falsa só aceita a secreta: o 401 para no primeiro pedido
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(escritas(t.s).length, 1);
  assertEquals(escritas(t.s)[0].h.apikey, jwt);
  assertEquals(escritas(t.s)[0].h.authorization, `Bearer ${jwt}`);
  assert(!JSON.stringify(r).includes(jwt));
});

Deno.test("foto citada que não está na pasta: recusa sem rede", async () => {
  const lista = LISTA();
  lista.produtos[0].fotos = ["fotos/sumiu.jpg"];
  const t = await montar({ lista });
  const r = await t.rodar();
  assertEquals(r.veredito, "NÃO");
  assertStringIncludes(r.mensagem, "fotos/sumiu.jpg");
  assertEquals(t.s.chamadas, []);
});

Deno.test("--revisao escreve a página ao lado da lista, sem rede", async () => {
  const t = await montar();
  const r = await t.rodar({ revisao: true });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(t.s.chamadas, []);
  const html = await Deno.readTextFile(`${t.pasta}/revisao.html`);
  assertStringIncludes(html, "Vestido Exemplo");
  assertStringIncludes(html, "data:image/webp;base64,");
  assertStringIncludes(html, r.assinatura);
});

Deno.test("argumentos: ensaio é o padrão e o desconhecido é recusado", () => {
  assertEquals(lerArgumentos(["--lista", "a.json", "--ref", REF]), {
    lista: "a.json",
    ref: REF,
    gravar: false,
    revisao: false,
    ligarDesligados: [],
  });
  assertEquals(
    lerArgumentos([
      "--lista",
      "a.json",
      "--ref",
      REF,
      "--ligar-desligados",
      "4,7",
    ]).ligarDesligados,
    [4, 7],
  );
  assertEquals(
    lerArgumentos([
      "--lista",
      "a.json",
      "--ref",
      REF,
      "--gravar",
      "--assinatura",
      "f".repeat(64),
    ]).gravar,
    true,
  );
  for (const ruim of [
    [],
    ["--lista", "a.json"],
    ["--ref", REF],
    ["--lista", "a.json", "--ref", "curto"],
    ["--lista", "a.json", "--ref", REF, "--aplicar"],
    ["--lista", "a.json", "--ref", REF, "--assinatura", "abc"],
    ["--lista", "a.json", "--ref", REF, "--gravar", "--revisao"],
    ["--lista", "a.json", "--ref", REF, "--gravar"],
    ["--lista", "a.json", "--ref", REF, "--ligar-desligados"],
    ["--lista", "a.json", "--ref", REF, "--ligar-desligados", "--gravar"],
    ["--lista", "a.json", "--ref", REF, "--ligar-desligados", "0"],
    ["--lista", "a.json", "--ref", REF, "--ligar-desligados", "4,"],
    ["--lista", "a.json", "--ref", REF, "--ligar-desligados", "todos"],
  ]) {
    assertThrows(() => lerArgumentos(ruim), Error, "Uso:", ruim.join(" "));
  }
});

Deno.test("número fora do lote no --ligar-desligados: nada é gravado", async () => {
  const t = await montar();
  const aprovada = await t.assinatura();
  const r = await t.rodar({
    gravar: true,
    assinatura: aprovada,
    ligarDesligados: [99],
  });
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertStringIncludes(r.mensagem, "nº 99");
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s));
});

// ─── loja entregue por base: a lojista já usa o painel ──────────────────────

const ENTREGUE = [{ ref: REF, pronta: true }];
const DO_PAINEL = (nome = "Produto da casa") => ({
  id: "11111111-1111-4111-8111-111111111111",
  nome,
  ativo: true,
  deleted_at: null,
});

Deno.test("entregue por base: grava ao lado do que é do painel, avisando", async () => {
  const t = await montar({ reserva: ENTREGUE, temPedido: true });
  t.s.db.produtos.push(DO_PAINEL());
  const ensaio = await t.rodar();
  assertEquals(ensaio.veredito, "SIM", ensaio.mensagem);
  assertStringIncludes(t.saida.join("\n"), "Produto da casa");
  assertStringIncludes(t.saida.join("\n"), "pedido");
  assertEquals(daLoja(t.s), []);
  const consultas = t.s.chamadas.filter((c) =>
    c.url.includes("database/query"),
  );
  assertEquals(consultas.length, 2);
  for (const c of consultas) {
    assertEquals(JSON.parse(c.corpo).read_only, true);
    // o e-mail da lojista está na reserva e não é preciso
    assert(!JSON.parse(c.corpo).query.includes("email"));
  }

  const r = await t.gravar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(
    t.s.db.produtos.map((p) => p.nome),
    ["Produto da casa", "Vestido Exemplo", "Blusa Exemplo"],
  );
  assertEquals(t.s.db.produtos[0], DO_PAINEL(), "o do painel não é tocado");
  assert(!escritas(t.s).some((c) => c.url.includes(DO_PAINEL().id)));
  assert(!escritas(t.s).some((c) => c.url.includes("reserva_entrega")));
});

Deno.test("reserva que não prova a entrega: recusa como hoje", async () => {
  for (const reserva of [
    null,
    [],
    [{ ref: REF, pronta: false }],
    [{ ref: REF, pronta: "true" }],
    [{ ref: "outralojaaaaaaaaaaaa", pronta: true }],
    [...ENTREGUE, ...ENTREGUE],
  ]) {
    for (const [temPedido, produtos, trecho] of [
      [false, [DO_PAINEL()], "Produto da casa"],
      [true, [], "pedido"],
    ]) {
      const t = await montar({ reserva, temPedido });
      t.s.db.produtos.push(...produtos);
      const ensaio = await t.rodar();
      assertEquals(ensaio.veredito, "NÃO", ensaio.mensagem);
      assertStringIncludes(ensaio.mensagem, trecho);
      const r = await t.rodar({ gravar: true, assinatura: ensaio.assinatura });
      assertEquals(r.veredito, "NÃO", r.mensagem);
      assertStringIncludes(r.mensagem, trecho);
      assertEquals(daLoja(t.s), []);
      assert(!pediuChave(t.s));
    }
  }
});

Deno.test("reserva que não dá para ler: não grava", async () => {
  const t = await montar({
    reserva: ENTREGUE,
    falhar: (c) =>
      c.corpo.includes("FROM public.ikcous_reserva_entrega")
        ? resposta(500, {})
        : null,
  });
  const r = await t.rodar();
  assert(r.veredito !== "SIM", r.mensagem);
  assertStringIncludes(r.mensagem, "HTTP 500");
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s));
});

Deno.test("entregue: item com o nome de um do painel não é duplicado", async () => {
  const t = await montar({ reserva: ENTREGUE });
  t.s.db.produtos.push(DO_PAINEL("BLUSA  exemplo"));
  const r = await t.gravar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(
    t.s.db.produtos.map((p) => p.nome),
    ["BLUSA  exemplo", "Vestido Exemplo"],
  );
  assertStringIncludes(r.mensagem, "de FORA");
  t.saida.length = 0;
  const ensaio = await t.rodar();
  assertStringIncludes(t.saida.join("\n"), "nº 2 Blusa Exemplo");
  assertStringIncludes(t.saida.join("\n"), "BLUSA  exemplo");
  assertStringIncludes(ensaio.mensagem, "de FORA");
});

Deno.test("entregue: com tudo já no painel, não pede a chave", async () => {
  const t = await montar({ reserva: ENTREGUE });
  t.s.db.produtos.push(DO_PAINEL("Vestido Exemplo"), {
    ...DO_PAINEL("Blusa Exemplo"),
    id: "44444444-4444-4444-8444-444444444444",
  });
  const r = await t.gravar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertStringIncludes(r.mensagem, "nada a gravar");
  assertStringIncludes(r.mensagem, "de FORA");
  assert(!t.saida.join("\n").includes("já está na loja"));
  assertEquals(daLoja(t.s), []);
  assert(!pediuChave(t.s));
});

Deno.test("IKCOUS e Savy recusam mesmo com reserva pronta", async () => {
  for (const ref of ["cafkrminfnokvgjqtkle", "gnjsrucsmjkajijrakzr"]) {
    // nem um lojas.json trocado as solta: os refs fixos continuam
    const trocado = structuredClone(LOJAS);
    for (const loja of Object.values(trocado.lojas)) {
      loja.ref = "refqualqueraaaaaaaaa";
    }
    const t = await montar({
      lista: { ...LISTA(), ref },
      reserva: [{ ref, pronta: true }],
      lojas: trocado,
    });
    const r = await t.rodar({ ref });
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertStringIncludes(r.mensagem, "já existe");
    assertEquals(t.s.chamadas, []);
  }
});

Deno.test("base em branco antes da entrega: preço de exemplo com estoque 0 entra e liga", async () => {
  const lista = {
    ref: REF,
    produtos: [
      {
        numero: 1,
        nome: "Bolsa Exemplo",
        preco: "99,90",
        fontePreco: "EXEMPLO",
        estoque: 0,
      },
      {
        numero: 2,
        nome: "Tênis Exemplo",
        preco: "99,90",
        fontePreco: "EXEMPLO",
        variacoes: [{ nome: "Tamanho", valor: "37", estoque: 0 }],
      },
    ],
  };
  // a reserva da base existe e ninguém a pegou: loja ainda não entregue
  const t = await montar({ lista, reserva: [{ ref: REF, pronta: false }] });
  const r = await t.gravar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assertEquals(
    t.s.db.produtos.map((p) => [p.preco_venda, p.estoque, p.ativo]),
    [
      [99.9, 0, true],
      [99.9, 0, true],
    ],
  );
  assertEquals(
    t.s.db.product_variants.map((v) => v.stock_increment),
    [0],
  );
  // carregar não cria conta nem mexe nos ajustes: a base segue em branco e em
  // manutenção, como o botão da entrega exige
  for (const c of daLoja(t.s)) {
    assert(
      !/\/auth\/|store_config|profiles|dono_da_loja|\/rpc\//.test(c.url),
      c.url,
    );
  }
  assert(
    t.s.chamadas
      .filter((c) => c.url.includes("database/query"))
      .every((c) => JSON.parse(c.corpo).read_only === true),
  );
});
