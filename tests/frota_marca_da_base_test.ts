// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes do próprio arquivo. */
/**
 * O comando que põe a marca numa loja EM BRANCO sem o dono digitar a chave
 * (scripts/frota/marca-da-base.mjs). O que este arquivo trava:
 *  - a chave de serviço só vai no cabeçalho do pedido à própria loja: nunca na
 *    saída, no erro, no resultado, em arquivo, no ambiente, em URL, em corpo
 *    de pedido nem nos argumentos entregues ao identidade-bootstrap;
 *  - IKCOUS, Savy e os alvos legados são recusados antes de qualquer rede;
 *  - o ensaio é o padrão: não pede a chave e não toca na loja;
 *  - loja com qualquer conta de usuário ou dona não recebe a marca.
 *
 * O identidade-bootstrap que roda é o VERDADEIRO. Nenhuma rede real: a gestão
 * e a loja são falsas, o cofre é de memória, os arquivos vão para uma pasta
 * temporária. Dados inventados.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { criarCofreMemoria } from "../scripts/frota/cofre-local.mjs";
import { lerArgumentos, marcaDaBase } from "../scripts/frota/marca-da-base.mjs";
import { principal as bootstrapReal } from "../scripts/identidade-bootstrap.mjs";

// o identidade-bootstrap usa o esbuild (processo auxiliar) e o supabase-js
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const teste = (name, fn) => Deno.test({ name, fn, ...SEM_SANITIZAR });

const REF = "refdalojanovaaaaaaaa";
const SLUG = "base-um";
const DOMINIO = `${SLUG}.vercel.app`;
// montadas em pedaços: o secretlint barraria o literal, mesmo inventado
const SECRETA = ["sb", "secret", "CHAVE_SECRETA_FALSA_0123456789"].join("_");
const PUBLICAVEL = ["sb", "publishable", "PUBLICA_FALSA_0123456789"].join("_");
const ACCESS = ["sbp", "oauth", "ACCESS_FALSO_0123456789abcdef"].join("_");
const AGORA = 1_800_000_000_000;
const REF_IKCOUS = "cafkrminfnokvgjqtkle";
const REF_SAVY = "gnjsrucsmjkajijrakzr";
const REF_LEGADO = "refdosandboxaaaaaaaa";
const LOJAS = {
  lojas: {
    loja: { ref: REF_IKCOUS, classe: "legado" },
    sandbox: {
      ref: REF_LEGADO,
      refDasFunctions: "reffunctionslegadoaa",
      classe: "legado",
    },
    "ikcous-publicada": { ref: REF_IKCOUS, classe: "assinante" },
    savy: { ref: REF_SAVY, classe: "assinante" },
  },
};
const IDENTIDADE_NULA = {
  store_name: null,
  store_city: null,
  store_state: null,
  primary_color: null,
  secondary_color: null,
  accent_color: null,
  logo_url: null,
  branding_assets: null,
};

const sha256Hex = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

/** Um kit como o do kit-da-marca, com imagens de mentira (só a assinatura
 * PNG): o leitor confere assinatura, sha, tamanho e as medidas DECLARADAS. */
async function escreverKit(pasta, slug = SLUG) {
  const objetos = {};
  const asset = async (nome, width, height, enfeite) => {
    const bytes = new Uint8Array([
      137,
      80,
      78,
      71,
      13,
      10,
      26,
      10,
      enfeite,
      width % 251,
      height % 251,
    ]);
    const sha256 = await sha256Hex(bytes);
    await Deno.mkdir(`${pasta}/objetos/${sha256}`, { recursive: true });
    await Deno.writeFile(`${pasta}/objetos/${sha256}/${nome}`, bytes);
    const caminho = `v1/${sha256}/${nome}`;
    objetos[caminho] = bytes;
    return {
      path: caminho,
      sha256,
      media_type: "image/png",
      bytes: bytes.length,
      width,
      height,
    };
  };
  const logo = await asset("logo.png", 512, 512, 1);
  const assets = {
    version: 1,
    originals: [logo],
    header: logo,
    loader: logo,
    favicon: await asset("favicon-64.png", 64, 64, 2),
    apple_touch: await asset("apple-touch-180.png", 180, 180, 3),
    icon_192: await asset("icon-192.png", 192, 192, 4),
    icon_512: await asset("icon-512.png", 512, 512, 5),
    maskable_512: await asset("maskable-512.png", 512, 512, 6),
    og: await asset("og-1200x630.png", 1200, 630, 7),
  };
  await Deno.mkdir(`${pasta}/${slug}`, { recursive: true });
  await Deno.writeTextFile(
    `${pasta}/${slug}/branding-assets.json`,
    JSON.stringify(assets),
  );
  await Deno.writeTextFile(
    `${pasta}/${slug}/valores.json`,
    JSON.stringify({
      store_name: "Loja",
      primary_color: "#18181B",
      secondary_color: "#FFFFFF",
      accent_color: "#A1A1AA",
      store_city: null,
      store_state: null,
    }),
  );
  return objetos;
}

const resposta = (status, corpo) =>
  new Response(corpo === undefined ? null : JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A gestão e a loja falsas. `o.falhar(chamada)` força uma resposta (ou lança). */
function supabaseFalso(o = {}) {
  const s = {
    chamadas: [],
    balde: new Map(),
    identidade: o.identidade ?? { ...IDENTIDADE_NULA },
    revisao: "0",
  };
  s.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const metodo = init.method ?? "GET";
    const h = Object.fromEntries(new Headers(init.headers ?? {}).entries());
    const corpo =
      typeof init.body === "string"
        ? init.body
        : init.body
          ? new TextDecoder().decode(init.body)
          : "";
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
        const reveal = u.searchParams.get("reveal") === "true";
        return resposta(200, [
          { name: "default", type: "publishable", api_key: PUBLICAVEL },
          {
            name: "default",
            type: "secret",
            api_key: reveal && !o.mascarada ? SECRETA : "sb_secret_abc••••",
          },
        ]);
      }
      if (u.pathname === `/v1/projects/${REF}/database/query`) {
        return resposta(201, [
          o.linha ?? {
            leitura_filtrada: false,
            contas: 0,
            donos: 0,
            dominio_publico: DOMINIO,
          },
        ]);
      }
      return resposta(404, {});
    }
    if (u.host !== `${REF}.supabase.co`) return resposta(404, {});
    const publico = "/storage/v1/object/public/branding/";
    if (u.pathname.startsWith(publico)) {
      const objeto = s.balde.get(u.pathname.slice(publico.length));
      return objeto
        ? new Response(objeto, { headers: { "content-type": "image/png" } })
        : resposta(400, { error: "not_found" });
    }
    if (u.pathname === "/rest/v1/v_store_config") {
      return u.searchParams.get("select") === "dominio_publico"
        ? resposta(200, [{ dominio_publico: DOMINIO }])
        : resposta(200, [s.identidade]);
    }
    if (h.apikey !== SECRETA) return resposta(401, {});
    if (u.pathname === "/rest/v1/rpc/read_store_identity") {
      return resposta(200, { revision: s.revisao, identity: s.identidade });
    }
    if (u.pathname === "/rest/v1/rpc/save_store_identity") {
      s.identidade = JSON.parse(corpo).desired_identity;
      s.revisao = "1";
      return resposta(200, { revision: s.revisao, identity: s.identidade });
    }
    const envio = "/storage/v1/object/branding/";
    if (u.pathname.startsWith(envio)) {
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      s.balde.set(u.pathname.slice(envio.length), bytes);
      return resposta(200, { Key: "branding" });
    }
    return resposta(404, {});
  };
  return s;
}

async function montar(o = {}) {
  const pasta = await Deno.makeTempDir();
  if (!o.semKit) await escreverKit(pasta, o.slug);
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
  const tela = [];
  const argvs = [];
  const deps = {
    fetch: s.fetch,
    cofre,
    agora: () => AGORA,
    lojasBrutas: o.lojasBrutas ?? (() => structuredClone(o.lojas ?? LOJAS)),
    out: (linha) => tela.push(linha),
    bootstrap: (argv, env, fabricas) => {
      argvs.push(argv);
      return bootstrapReal(argv, env, fabricas);
    },
  };
  /** roda o comando guardando TUDO o que foi escrito no console */
  const rodar = async (pedido = {}) => {
    const originais = {};
    for (const m of ["log", "error", "warn", "info", "debug"]) {
      originais[m] = console[m];
      console[m] = (...a) =>
        tela.push(
          a.map((x) => (typeof x === "string" ? x : Deno.inspect(x))).join(" "),
        );
    }
    try {
      const r = await marcaDaBase(
        { loja: o.slug ?? SLUG, ref: REF, kit: pasta, ...pedido },
        deps,
      );
      tela.push(`${r.veredito}: ${r.mensagem}`);
      return r;
    } finally {
      Object.assign(console, originais);
    }
  };
  return { pasta, s, tela, argvs, rodar, cofre };
}

const daLoja = (s) => s.chamadas.filter((c) => c.host === `${REF}.supabase.co`);
const pediuChave = (s) => s.chamadas.some((c) => c.url.includes("api-keys"));
const gravacoes = (s) => daLoja(s).filter((c) => c.metodo !== "GET");

async function arquivosDe(pasta) {
  const lista = [];
  for await (const e of Deno.readDir(pasta)) {
    const caminho = `${pasta}/${e.name}`;
    if (e.isDirectory) lista.push(...(await arquivosDe(caminho)));
    else lista.push(caminho);
  }
  return lista;
}

/** A chave não aparece em lugar nenhum fora do cabeçalho do pedido à loja. */
async function semAChave(t) {
  assert(!t.tela.join("\n").includes(SECRETA), "a chave apareceu na saída");
  assert(!t.tela.join("\n").includes("CHAVE_SECRETA"), "pedaço da chave");
  assert(!JSON.stringify(t.argvs).includes(SECRETA), "chave em argumento");
  for (const arquivo of await arquivosDe(t.pasta)) {
    assert(
      !(await Deno.readTextFile(arquivo)).includes(SECRETA),
      `chave no arquivo ${arquivo}`,
    );
  }
  assert(!Object.values(Deno.env.toObject()).some((v) => v.includes(SECRETA)));
  for (const c of t.s.chamadas) {
    assert(!c.url.includes(SECRETA), "chave em URL");
    assert(!c.corpo.includes(SECRETA), "chave em corpo de pedido");
    if (c.host !== `${REF}.supabase.co`) {
      assert(!Object.values(c.h).some((v) => v.includes(SECRETA)));
    }
  }
}

teste("ensaio (o padrão) não lê a chave e não toca na loja", async () => {
  const t = await montar();
  const r = await t.rodar();
  assertEquals(r.veredito, "SIM", r.mensagem);
  assert(!pediuChave(t.s), "o ensaio pediu as chaves");
  assertEquals(daLoja(t.s), []);
  assertEquals(t.argvs, []);
  const consultas = t.s.chamadas.filter((c) =>
    c.url.includes("database/query"),
  );
  assertEquals(consultas.length, 1);
  assertEquals(JSON.parse(consultas[0].corpo).read_only, true);
  assertStringIncludes(r.mensagem, "nada foi gravado");
  assertStringIncludes(r.mensagem, "--aplicar");
});

teste(
  "aplicar: grava a marca, e a chave só vai no cabeçalho da loja",
  async () => {
    const t = await montar();
    const r = await t.rodar({ aplicar: true });
    assertEquals(r.veredito, "SIM", `${r.mensagem}\n${t.tela.join("\n")}`);
    assertEquals(t.s.identidade.store_name, "Loja");
    assertEquals(t.s.balde.size, 7);
    assert(daLoja(t.s).some((c) => c.h.apikey === SECRETA));
    const relatorio = JSON.parse(
      await Deno.readTextFile(`${t.pasta}/relatorio-marca.json`),
    );
    assertEquals(relatorio.prova, "ok");
    assertEquals(t.argvs[0].slice(0, 6), [
      "--alvo-novo",
      SLUG,
      "--ref",
      REF,
      "--dominio",
      DOMINIO,
    ]);
    await semAChave(t);
  },
);

const comAChave = () => new Error(`falhou usando ${SECRETA} no pedido`);
const FALHAS = {
  "a leitura da identidade lança com a chave na mensagem": (c) => {
    if (c.url.includes("read_store_identity")) throw comAChave();
  },
  "a leitura da identidade responde 500 ecoando a chave": (c) =>
    c.url.includes("read_store_identity")
      ? resposta(500, { code: "XX000", message: SECRETA })
      : null,
  "o envio do objeto responde 500 ecoando a chave": (c) =>
    c.metodo === "POST" && c.u.pathname.startsWith("/storage/v1/object/")
      ? resposta(500, { error: SECRETA, message: SECRETA })
      : null,
  "a consulta pública do balde lança com a chave": (c) => {
    if (c.u.pathname.startsWith("/storage/v1/object/public/"))
      throw comAChave();
  },
  "a gravação lança com a chave": (c) => {
    if (c.url.includes("save_store_identity")) throw comAChave();
  },
  "a gravação responde 500 ecoando a chave": (c) =>
    c.url.includes("save_store_identity")
      ? resposta(500, { code: SECRETA, message: SECRETA, details: SECRETA })
      : null,
  "a leitura das chaves responde 500 ecoando a chave": (c) =>
    c.url.includes("reveal=true") ? resposta(500, { message: SECRETA }) : null,
};

for (const [nome, falhar] of Object.entries(FALHAS)) {
  teste(`falha sem vazar a chave: ${nome}`, async () => {
    const t = await montar({ falhar });
    const r = await t.rodar({ aplicar: true });
    assert(r.veredito !== "SIM", r.mensagem);
    await semAChave(t);
  });
}

teste("gravação sem confirmação é INCERTO, não NÃO", async () => {
  const t = await montar({
    falhar: (c) =>
      c.url.includes("save_store_identity") ? resposta(502, {}) : null,
  });
  const r = await t.rodar({ aplicar: true });
  assertEquals(r.veredito, "INCERTO", r.mensagem);
});

teste("IKCOUS, Savy e legado: recusa antes de qualquer rede", async () => {
  const pedidos = [
    { ref: REF_IKCOUS },
    { ref: REF_SAVY },
    { ref: REF_LEGADO },
    { ref: "reffunctionslegadoaa" },
    { loja: "ikcous" },
    { loja: "ikcous-publicada" },
    { loja: "savy" },
    { loja: "loja" },
    { loja: "sandbox" },
  ];
  for (const pedido of pedidos) {
    for (const aplicar of [false, true]) {
      const t = await montar({ slug: pedido.loja });
      const r = await t.rodar({ ...pedido, aplicar });
      assertEquals(
        r.veredito,
        "NÃO",
        `${JSON.stringify(pedido)} ${r.mensagem}`,
      );
      assertEquals(t.s.chamadas, [], JSON.stringify(pedido));
    }
  }
});

teste("os refs fixos valem mesmo com o lojas.json trocado", async () => {
  const lojas = {
    lojas: {
      "ikcous-publicada": { ref: "refinventadoaaaaaaaa" },
      savy: { ref: "refinventadobbbbbbbb" },
    },
  };
  for (const ref of [REF_IKCOUS, REF_SAVY]) {
    const t = await montar({ lojas });
    const r = await t.rodar({ ref, aplicar: true });
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertEquals(t.s.chamadas, []);
  }
});

teste("sem conseguir ler as lojas protegidas, não segue", async () => {
  for (const lojasBrutas of [
    () => {
      throw new Error("arquivo sumiu");
    },
    () => ({ lojas: {} }),
    () => ({}),
    () => ({ lojas: { savy: LOJAS.lojas.savy } }),
  ]) {
    const t = await montar({ lojasBrutas });
    const r = await t.rodar({ aplicar: true });
    assertEquals(r.veredito, "INCERTO", r.mensagem);
    assertEquals(t.s.chamadas, []);
  }
});

teste("loja que já tem conta ou dona: recusa sem ler a chave", async () => {
  const base = { leitura_filtrada: false, dominio_publico: DOMINIO };
  for (const linha of [
    { ...base, contas: 1, donos: 0 },
    { ...base, contas: 0, donos: 1 },
    { ...base, contas: 3, donos: 1 },
  ]) {
    for (const aplicar of [false, true]) {
      const t = await montar({ linha });
      const r = await t.rodar({ aplicar });
      assertEquals(r.veredito, "NÃO", r.mensagem);
      assertStringIncludes(r.mensagem, "em branco");
      assert(!pediuChave(t.s));
      assertEquals(daLoja(t.s), []);
    }
  }
});

teste("leitura que não prova a loja em branco é INCERTO", async () => {
  const boa = {
    leitura_filtrada: false,
    contas: 0,
    donos: 0,
    dominio_publico: DOMINIO,
  };
  for (const linha of [
    { ...boa, leitura_filtrada: true },
    { ...boa, contas: "0" },
    { ...boa, donos: null },
    { ...boa, contas: -1 },
    { contas: 0, donos: 0, dominio_publico: DOMINIO },
    {},
  ]) {
    const t = await montar({ linha });
    const r = await t.rodar({ aplicar: true });
    assertEquals(r.veredito, "INCERTO", JSON.stringify(linha));
    assert(!pediuChave(t.s));
    assertEquals(daLoja(t.s), []);
  }
  const caida = await montar({
    falhar: (c) =>
      c.url.includes("database/query") ? resposta(500, {}) : null,
  });
  const r = await caida.rodar({ aplicar: true });
  assert(r.veredito !== "SIM", r.mensagem);
  assert(!pediuChave(caida.s));
});

teste("domínio de outra loja na ficha: recusa sem ler a chave", async () => {
  for (const dominio_publico of ["outra-loja.vercel.app", null]) {
    const t = await montar({
      linha: { leitura_filtrada: false, contas: 0, donos: 0, dominio_publico },
    });
    const r = await t.rodar({ aplicar: true });
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assert(!pediuChave(t.s));
    assertEquals(daLoja(t.s), []);
  }
});

teste("sem o pacote de imagens: para antes de qualquer rede", async () => {
  const t = await montar({ semKit: true });
  for (const aplicar of [false, true]) {
    const r = await t.rodar({ aplicar });
    assertEquals(r.veredito, "NÃO", r.mensagem);
    assertStringIncludes(r.mensagem, "kit-da-marca");
  }
  assertEquals(t.s.chamadas, []);
});

teste("chave só mascarada (sem o escopo): nada é gravado", async () => {
  const t = await montar({ mascarada: true });
  const r = await t.rodar({ aplicar: true });
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(daLoja(t.s), []);
});

teste("loja que já tem outra marca: não sobrescreve", async () => {
  const t = await montar({
    identidade: { ...IDENTIDADE_NULA, store_name: "Outra marca" },
  });
  const r = await t.rodar({ aplicar: true });
  assertEquals(r.veredito, "NÃO", r.mensagem);
  assertEquals(gravacoes(t.s), []);
  await semAChave(t);
});

teste("rodar duas vezes não grava de novo", async () => {
  const t = await montar();
  assertEquals((await t.rodar({ aplicar: true })).veredito, "SIM");
  const feitas = gravacoes(t.s).length;
  // com o relatório da primeira ainda na pasta: para antes da chave
  t.s.chamadas.length = 0;
  const repetida = await t.rodar({ aplicar: true });
  assertEquals(repetida.veredito, "NÃO", repetida.mensagem);
  assertStringIncludes(repetida.mensagem, "relatorio-marca.json");
  assert(!pediuChave(t.s));
  // sem o relatório: a marca já é essa, e nada é escrito
  await Deno.remove(`${t.pasta}/relatorio-marca.json`);
  const r = await t.rodar({ aplicar: true });
  assertEquals(r.veredito, "SIM", r.mensagem);
  assert(feitas > 0);
  assertEquals(gravacoes(t.s), []);
});

teste("os argumentos: sem lugar para chave, e o erro não ecoa nada", () => {
  const bons = ["--loja", SLUG, "--ref", REF, "--kit", "pasta"];
  assertEquals(lerArgumentos(bons), {
    loja: SLUG,
    ref: REF,
    kit: "pasta",
    aplicar: false,
  });
  assertEquals(lerArgumentos([...bons, "--aplicar"]).aplicar, true);
  for (const argv of [
    [...bons, SECRETA],
    [...bons, `--chave=${SECRETA}`],
    [...bons, "--chave", SECRETA],
    ["--loja", SECRETA, "--ref", REF, "--kit", "pasta"],
    ["--loja", SLUG, "--ref", SECRETA, "--kit", "pasta"],
    ["--loja", "../fora", "--ref", REF, "--kit", "pasta"],
    ["--loja", SLUG, "--ref", REF],
    [],
  ]) {
    const erro = assertThrows(() => lerArgumentos(argv));
    assert(!erro.message.includes("CHAVE_SECRETA"), erro.message);
  }
});
