// @ts-nocheck
/* eslint-disable no-control-regex -- o teste procura, de propósito, caracteres de controle e separadores Unicode que a rede poderia mandar. */
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * Situação da frota (scripts/frota/situacao-da-frota.mjs +
 * .github/workflows/situacao-da-frota.yml): quadro INFORMATIVO de quem está com
 * a versão atrás / em dia / sem resposta. O que este arquivo trava:
 *
 *  - o agrupamento (atrás, em dia, sem resposta/fora do ar por decisão);
 *  - manutenção, adormecida, encerrada, banco indisponível e 308 (domínio
 *    próprio) NUNCA são "atrás", mesmo servindo uma versão velha;
 *  - a referência de "atrás": o `sha` informado, ou o que o canário (IKCOUS) serve;
 *    sem nenhum dos dois, nada é dito "atrás" nem "em dia";
 *  - o rótulo "INFORMATIVO" abre o relatório e o que NÃO foi conferido o fecha;
 *  - lista de lojas ilegível = saída diferente de 0; o resto sai 0;
 *  - o script não importa o portão de release (nem nada além da sonda do
 *    conferir-frota); o workflow não tem segredo, agenda nem escrita.
 *
 * O "ar" é um fetch de mentira em processo: a sonda é a REAL
 * (conferir-frota.mjs), só a rede é dublê.
 */
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import {
  AVISO_INFORMATIVO,
  AVISO_NAO_LIDOS,
  PRAZO_DO_QUADRO_MS,
  classificarSituacao,
  escolherReferencia,
  limparTextoDaRede,
  main,
  montarQuadro,
  naoFoiLida,
  situacaoDaFrota,
} from "../scripts/frota/situacao-da-frota.mjs";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const SCRIPT = join(RAIZ, "scripts/frota/situacao-da-frota.mjs");
const WORKFLOW = join(RAIZ, ".github/workflows/situacao-da-frota.yml");
const RUNBOOK = join(RAIZ, "docs/runbooks/producao-unica-fonte.md");

const SHA_NOVO = "a1580759629ae0568f76923a0daff6287a21f780";
const SHA_VELHO = "07a12ddd335999c4012054820fedc86e558d98b6";
const IDENT =
  "e624eb93691a856f01918d24c8cea4fecfb03b0c900c5c101c4734c3d4a4495c";

const REF_IKCOUS = "cafkrminfnokvgjqtkle";
const REF_SAVY = "gnjsrucsmjkajijrakzr";
const REF_ADORMECIDA = "aaaaaaaaaaaaaaaaaaaa";
const REF_ENCERRADA = "bbbbbbbbbbbbbbbbbbbb";

const D_IKCOUS = "ikcous.vercel.app";
const D_SAVY = "savy.vercel.app";
const D_ADORMECIDA = "adormecida.vercel.app";
const D_ENCERRADA = "encerrada.vercel.app";
const D_BANCO = "banco-fora.vercel.app";
const D_MANUTENCAO = "manutencao.vercel.app";
const D_PROPRIO = "proprio.vercel.app";
const D_MORTO = "morto.vercel.app";

/** Política de mentira: controla quais endereços existem e o papel de cada um. */
const politica = (extra = {}) => ({
  enderecosEsperados: [
    { dominio: D_PROPRIO, estado: "redirecionamento", para: D_IKCOUS },
    { dominio: D_MANUTENCAO, estado: "manutencao" },
  ],
  enderecosDeReserva: [
    D_IKCOUS,
    D_SAVY,
    D_ADORMECIDA,
    D_ENCERRADA,
    D_BANCO,
    D_MORTO,
  ],
  lojasQueNuncaDormem: [
    { ref: REF_IKCOUS, nome: "IKCOUS" },
    { ref: REF_SAVY, nome: "Savy" },
  ],
  aliasesDePreview: [],
  ...extra,
});

// ------------------------------------------------------------------ o "ar" simulado

const versaoJson = (sha, codeVersion = "1.5.260") =>
  JSON.stringify({
    version: `${codeVersion}-sha.${sha.slice(0, 7)}-identity.${IDENT}`,
    codeVersion,
    codeSha: sha,
    identityRevision: IDENT,
    source: "database",
    promotable: true,
  });

const paginaDeLoja = (ref, titulo) =>
  `<!doctype html><html><head><title>${titulo}</title></head><body><script src="https://${ref}.supabase.co/x.js"></script></body></html>`;

const loja = (sha, ref, titulo, extra = {}) => ({
  sha,
  codeVersion: "1.5.260",
  pagina: {
    status: 200,
    headers: { "x-ikcous-caderneta": "hit", "x-ikcous-porteiro": "ok" },
    corpo: paginaDeLoja(ref, titulo),
  },
  ...extra,
});

const foraDoAr = (sha, estado, ref) => ({
  sha,
  codeVersion: "1.5.200",
  pagina: {
    status: estado === "adormecida" ? 503 : 410,
    headers: {
      "x-ikcous-caderneta": "hit",
      "x-ikcous-porteiro": estado,
      "x-ikcous-estado": estado,
      "x-ikcous-ref": ref,
    },
    corpo: "<html><head><title>Loja fechada</title></head><body></body></html>",
  },
});

/** fetch de mentira: o endereço some do mapa ou `derruba` = erro de rede. */
function fetchDe(mundo) {
  const chamadasDaPagina = {};
  return (url) => {
    const u = new URL(url);
    const e = mundo[u.hostname];
    if (!e || e.derruba) return Promise.reject(new TypeError("fetch failed"));
    if (e.erroDeRede) {
      const erro = new TypeError("fetch failed");
      erro.cause = { message: e.erroDeRede };
      return Promise.reject(erro);
    }
    if (u.pathname === "/version.json") {
      if (e.redireciona) {
        return Promise.resolve(
          new Response(null, {
            status: 308,
            headers: { location: `https://${e.redireciona}/version.json` },
          }),
        );
      }
      if (e.semVersao)
        return Promise.resolve(new Response("x", { status: 404 }));
      if (e.versaoCrua !== undefined)
        return Promise.resolve(
          new Response(JSON.stringify(e.versaoCrua), { status: 200 }),
        );
      const doc = JSON.parse(versaoJson(e.sha, e.codeVersion));
      return Promise.resolve(
        new Response(JSON.stringify({ ...doc, ...(e.versaoExtra ?? {}) }), {
          status: 200,
        }),
      );
    }
    if (e.redireciona) {
      return Promise.resolve(
        new Response(null, {
          status: 308,
          headers: { location: `https://${e.redireciona}${u.pathname}` },
        }),
      );
    }
    const n = (chamadasDaPagina[u.hostname] =
      (chamadasDaPagina[u.hostname] ?? -1) + 1);
    const pagina = typeof e.pagina === "function" ? e.pagina(n) : e.pagina;
    return Promise.resolve(
      new Response(pagina.corpo, {
        status: pagina.status,
        headers: pagina.headers,
      }),
    );
  };
}

const esperar = async () => {};

/** Frota de referência: IKCOUS e Savy em dia, o resto em situações especiais. */
function mundoBase() {
  return {
    [D_IKCOUS]: loja(SHA_NOVO, REF_IKCOUS, "IKCOUS"),
    [D_SAVY]: loja(SHA_NOVO, REF_SAVY, "Savy"),
    [D_ADORMECIDA]: foraDoAr(SHA_VELHO, "adormecida", REF_ADORMECIDA),
    [D_ENCERRADA]: foraDoAr(SHA_VELHO, "encerrada", REF_ENCERRADA),
    [D_BANCO]: {
      sha: SHA_VELHO,
      codeVersion: "1.5.200",
      pagina: {
        status: 503,
        headers: {
          "x-ikcous-caderneta": "hit",
          "x-ikcous-porteiro": "banco-indisponivel",
        },
        corpo: "<html><head><title>Fora</title></head><body></body></html>",
      },
    },
    [D_MANUTENCAO]: {
      sha: SHA_VELHO,
      codeVersion: "1.5.200",
      pagina: {
        status: 503,
        headers: { "x-ikcous-caderneta": "miss" },
        corpo:
          "<html><head><title>Manutenção</title></head><body></body></html>",
      },
    },
    [D_PROPRIO]: { redireciona: D_IKCOUS },
    [D_MORTO]: { derruba: true },
  };
}

const ler = (r, dominio) => r.linhas.find((l) => l.dominio === dominio);
const rodarSituacao = (mundo, opcoes = {}, pol = politica()) =>
  situacaoDaFrota(pol, {
    refCanario: REF_IKCOUS,
    fetchImpl: fetchDe(mundo),
    esperar,
    ...opcoes,
  });

// ------------------------------------------------------------------ agrupamento

Deno.test("agrupa em atrás, em dia e sem resposta, pela referência do canário", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = loja(SHA_VELHO, REF_SAVY, "Savy", { codeVersion: "1.5.259" });
  const r = await rodarSituacao(mundo);
  assertEquals(r.referencia.origem, "canario");
  assertEquals(r.referencia.sha, SHA_NOVO);
  assertEquals(ler(r, D_IKCOUS).grupo, "em-dia");
  assertEquals(ler(r, D_SAVY).grupo, "atras");
  assertEquals(ler(r, D_MORTO).grupo, "sem-resposta");
  assertStringIncludes(ler(r, D_SAVY).front, "1.5.259");
  assertStringIncludes(ler(r, D_SAVY).front, SHA_VELHO.slice(0, 7));
  // os três blocos aparecem no quadro, na ordem
  const q = r.quadro;
  const iA = q.indexOf("## ATRÁS");
  const iE = q.indexOf("## EM DIA");
  const iS = q.indexOf("## SEM RESPOSTA / FORA DO AR POR DECISÃO");
  assert(iA >= 0 && iE > iA && iS > iE, `ordem dos blocos: ${iA} ${iE} ${iS}`);
  assertStringIncludes(q, "| Loja | Front | Estado |");
  assertStringIncludes(q, "Savy");
  assertStringIncludes(q, "IKCOUS");
});

Deno.test("fora do ar por decisão, manutenção, banco fora e 308 NUNCA são 'atrás', mesmo com versão velha", async () => {
  const r = await rodarSituacao(mundoBase());
  for (const d of [
    D_ADORMECIDA,
    D_ENCERRADA,
    D_BANCO,
    D_MANUTENCAO,
    D_PROPRIO,
    D_MORTO,
  ]) {
    assertEquals(ler(r, d).grupo, "sem-resposta", `${d}: ${ler(r, d).estado}`);
  }
  assertStringIncludes(ler(r, D_ADORMECIDA).estado, "adormecida");
  assertStringIncludes(ler(r, D_ENCERRADA).estado, "encerrada");
  assertStringIncludes(ler(r, D_BANCO).estado, "banco");
  assertStringIncludes(ler(r, D_MANUTENCAO).estado, "manutenção");
  assertStringIncludes(ler(r, D_PROPRIO).estado, "308");
  assertStringIncludes(ler(r, D_MORTO).estado, "sem resposta");
  // a versão lida de quem a serve continua visível, só não vira "atrás"
  assertStringIncludes(ler(r, D_ADORMECIDA).front, "1.5.200");
  assertEquals(ler(r, D_PROPRIO).front, "—");
  assertEquals(ler(r, D_IKCOUS).grupo, "em-dia");
  assertEquals(r.linhas.filter((l) => l.grupo === "atras").length, 0);
});

Deno.test("308 em endereço NÃO declarado na política também é domínio próprio, não 'sem resposta' de rede", async () => {
  const mundo = mundoBase();
  mundo["outro-proprio.vercel.app"] = { redireciona: D_IKCOUS };
  const pol = politica({
    enderecosDeReserva: [D_IKCOUS, "outro-proprio.vercel.app"],
  });
  const r = await rodarSituacao(mundo, {}, pol);
  const l = ler(r, "outro-proprio.vercel.app");
  assertEquals(l.grupo, "sem-resposta");
  assertStringIncludes(l.estado, "domínio próprio");
  assert(!l.estado.includes("sem resposta"), l.estado);
});

Deno.test("página fora do normal não vira 'em dia': versão igual mas HTTP 500 fica em sem resposta", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = loja(SHA_NOVO, REF_SAVY, "Savy");
  mundo[D_SAVY].pagina.status = 500;
  const r = await rodarSituacao(mundo);
  assertEquals(ler(r, D_SAVY).grupo, "sem-resposta");
  assertStringIncludes(ler(r, D_SAVY).estado, "500");
});

Deno.test("version.json que não leu = sem resposta (nunca em dia por omissão)", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = loja(SHA_NOVO, REF_SAVY, "Savy", { semVersao: true });
  const r = await rodarSituacao(mundo);
  assertEquals(ler(r, D_SAVY).grupo, "sem-resposta");
  assertEquals(ler(r, D_SAVY).front, "—");
});

// ------------------------------------------------------------------ referência

Deno.test("referência: o sha informado vence o canário", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = loja(SHA_VELHO, REF_SAVY, "Savy");
  const r = await rodarSituacao(mundo, { sha: SHA_VELHO });
  assertEquals(r.referencia.origem, "informada");
  assertEquals(r.referencia.sha, SHA_VELHO);
  // com a referência velha, quem está na versão nova é que "destoa": atrás é só diferente da referência
  assertEquals(ler(r, D_SAVY).grupo, "em-dia");
  assertEquals(ler(r, D_IKCOUS).grupo, "atras");
  assertStringIncludes(r.quadro, SHA_VELHO);
  assertStringIncludes(r.quadro, "informado");
});

Deno.test("referência: sem sha, o canário (IKCOUS) é a régua, e o quadro diz isso e que não detecta frota inteira velha", async () => {
  const r = await rodarSituacao(mundoBase());
  assertEquals(r.referencia.dominio, D_IKCOUS);
  assertStringIncludes(r.quadro, "canário");
  assertStringIncludes(r.quadro, "IKCOUS");
  assertStringIncludes(r.quadro, "frota inteira");
});

Deno.test("referência: sem sha e com o canário mudo, ninguém é 'atrás' nem 'em dia'", async () => {
  const mundo = mundoBase();
  mundo[D_IKCOUS] = { derruba: true };
  const r = await rodarSituacao(mundo);
  assertEquals(r.referencia.sha, null);
  assert(r.linhas.every((l) => l.grupo === "sem-resposta"));
  assertStringIncludes(ler(r, D_SAVY).estado, "sem referência");
  assertStringIncludes(r.quadro, "SEM REFERÊNCIA");
});

Deno.test("escolherReferencia: canário só vale com a ficha dele lida (ref do IKCOUS) e version.json dentro do contrato", async () => {
  const mundo = mundoBase();
  // o endereço do IKCOUS passa a servir a ficha de OUTRA loja: não é o canário
  mundo[D_IKCOUS] = loja(SHA_NOVO, REF_SAVY, "Savy");
  mundo[D_SAVY] = loja(SHA_VELHO, REF_SAVY, "Savy");
  const r = await rodarSituacao(mundo);
  // nenhum endereço serve a ficha do ref do canário: sem régua, ninguém é "atrás"
  assertEquals(r.referencia.sha, null);
  assert(r.linhas.every((l) => l.grupo === "sem-resposta"));
  // version.json fora do contrato do canário também não serve de régua
  const sondaRuim = {
    dominio: D_IKCOUS,
    versao: { codeSha: SHA_NOVO, codeVersion: "x", identityRevision: "y" },
    ficha: {
      status: 200,
      caderneta: "hit",
      refs: [REF_IKCOUS],
      estavel: true,
    },
  };
  assertEquals(
    escolherReferencia([sondaRuim], { sha: null, refCanario: REF_IKCOUS }).sha,
    null,
  );
  assertEquals(
    escolherReferencia([], { sha: null, refCanario: REF_IKCOUS }).sha,
    null,
  );
});

// ------------------------------------------------------------------ rótulo e limites

Deno.test("o quadro abre com o rótulo INFORMATIVO e fecha com o que NÃO foi conferido", async () => {
  const r = await rodarSituacao(mundoBase());
  assertEquals(
    AVISO_INFORMATIVO,
    "INFORMATIVO: este quadro NÃO libera release; o portão de release é outro.",
  );
  assert(r.quadro.startsWith(AVISO_INFORMATIVO), r.quadro.slice(0, 120));
  const fim = r.quadro.slice(
    r.quadro.lastIndexOf("## O que NÃO foi conferido"),
  );
  assert(fim.startsWith("## O que NÃO foi conferido"));
  for (const termo of ["banco", "edge function", "tela do celular"]) {
    assertStringIncludes(fim, termo);
  }
  // nada depois da seção de limites além dos próprios itens
  assert(!/\n## /.test(fim.slice(3)), "a seção de limites é a última");
});

Deno.test("montarQuadro: grupo vazio mostra '(nenhuma)', nunca uma tabela vazia", () => {
  const q = montarQuadro({
    linhas: [],
    referencia: { sha: SHA_NOVO, origem: "informada" },
    inventario: { dominios: [], origem: "reserva" },
  });
  assertEquals((q.match(/\(nenhuma\)/g) ?? []).length, 3);
  assert(!q.includes("| Loja | Front | Estado |"));
});

Deno.test("classificarSituacao: texto de erro com '|' não quebra a tabela", () => {
  const q = montarQuadro({
    linhas: [
      {
        dominio: "x.vercel.app",
        loja: "x | y",
        grupo: "sem-resposta",
        estado: "falhou | de novo\nlinha 2",
        front: "—",
      },
    ],
    referencia: { sha: SHA_NOVO, origem: "informada" },
    inventario: { dominios: ["x.vercel.app"], origem: "reserva" },
  });
  assertStringIncludes(q, "falhou \\| de novo linha 2");
  assertStringIncludes(q, "x \\| y");
});

Deno.test("classificarSituacao: sonda sem nada lido e sem erro explicado ainda cai em sem resposta", () => {
  const l = classificarSituacao(
    {
      dominio: "z.vercel.app",
      versao: null,
      erroVersao: null,
      ficha: null,
      errosPagina: [],
      amostras: [],
    },
    { esperado: null, referenciaSha: SHA_NOVO, nomes: new Map() },
  );
  assertEquals(l.grupo, "sem-resposta");
});

// ------------------------------------------------------------------ o script (main)

async function rodarMain(argv, deps, env = {}) {
  const logs = [];
  const erros = [];
  const antes = { log: console.log, error: console.error };
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => erros.push(a.join(" "));
  try {
    const codigo = await main(argv, env, { esperar, ...deps });
    return { codigo, saida: logs.join("\n"), erro: erros.join("\n") };
  } finally {
    console.log = antes.log;
    console.error = antes.error;
  }
}

Deno.test("main: lê e imprime o quadro e sai 0 mesmo com loja atrás e sem resposta", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = loja(SHA_VELHO, REF_SAVY, "Savy");
  const r = await rodarMain([], {
    fetchImpl: fetchDe(mundo),
    lerPolitica: () => politica(),
    refCanario: REF_IKCOUS,
  });
  assertEquals(r.codigo, 0);
  assert(r.saida.startsWith(AVISO_INFORMATIVO));
  assertStringIncludes(r.saida, "## ATRÁS");
});

Deno.test("main: toda a frota sem resposta ainda sai 0 (a lista foi lida)", async () => {
  const r = await rodarMain([], {
    fetchImpl: () => Promise.reject(new TypeError("fetch failed")),
    lerPolitica: () => politica(),
    refCanario: REF_IKCOUS,
  });
  assertEquals(r.codigo, 0);
  assertStringIncludes(r.saida, "SEM RESPOSTA");
});

Deno.test("main: lista de lojas ilegível sai diferente de 0 e não imprime quadro", async () => {
  const quebra = await rodarMain([], {
    fetchImpl: fetchDe(mundoBase()),
    lerPolitica: () => {
      throw new Error("politica.json: JSON inválido");
    },
    refCanario: REF_IKCOUS,
  });
  assertEquals(quebra.codigo, 1);
  assertStringIncludes(quebra.erro, "lista de lojas");
  assert(!quebra.saida.includes("## ATRÁS"));
  // política legível mas sem nenhum endereço: também é lista ilegível
  const vazia = await rodarMain([], {
    fetchImpl: fetchDe(mundoBase()),
    lerPolitica: () =>
      politica({ enderecosDeReserva: [], enderecosEsperados: [] }),
    refCanario: REF_IKCOUS,
  });
  assertEquals(vazia.codigo, 1);
  const semCampo = await rodarMain([], {
    fetchImpl: fetchDe(mundoBase()),
    lerPolitica: () => ({}),
    refCanario: REF_IKCOUS,
  });
  assertEquals(semCampo.codigo, 1);
});

Deno.test("main: sha informado mal formado é erro de uso (2) e nada é sondado", async () => {
  let pedidos = 0;
  const r = await rodarMain(["--sha", "abc"], {
    fetchImpl: () => {
      pedidos++;
      return Promise.reject(new Error("não devia sondar"));
    },
    lerPolitica: () => politica(),
    refCanario: REF_IKCOUS,
  });
  assertEquals(r.codigo, 2);
  assertEquals(pedidos, 0);
  const desconhecido = await rodarMain(["--vercel"], {
    lerPolitica: () => politica(),
    refCanario: REF_IKCOUS,
  });
  assertEquals(desconhecido.codigo, 2);
});

Deno.test("main: escreve o mesmo quadro em stdout e no GITHUB_STEP_SUMMARY, e repetir dá o mesmo resultado (sem estado)", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const resumo = join(dir, "resumo.md");
    const deps = {
      fetchImpl: fetchDe(mundoBase()),
      lerPolitica: () => politica(),
      refCanario: REF_IKCOUS,
    };
    const a = await rodarMain([], deps, { GITHUB_STEP_SUMMARY: resumo });
    const gravado = await Deno.readTextFile(resumo);
    assertEquals(a.codigo, 0);
    assertStringIncludes(gravado, AVISO_INFORMATIVO);
    // o resumo é o quadro; o stdout é o quadro + o aviso fixo de NÃO LIDOS
    // (o mundo base tem um endereço morto), que NÃO vai para o resumo
    assertEquals(gravado.trim(), a.saida.replace(AVISO_NAO_LIDOS, "").trim());
    assert(!gravado.includes("::warning::"));
    // segunda rodada: mesma saída
    const resumo2 = join(dir, "resumo2.md");
    const b = await rodarMain([], deps, { GITHUB_STEP_SUMMARY: resumo2 });
    assertEquals(b.saida, a.saida);
    // sem a variável: só stdout, sem tropeçar
    const c = await rodarMain([], deps, {});
    assertEquals(c.codigo, 0);
    // resumo impossível de gravar não derruba a leitura
    const d = await rodarMain([], deps, {
      GITHUB_STEP_SUMMARY: join(dir, "nao-existe", "x.md"),
    });
    assertEquals(d.codigo, 0);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("main com a política e o cadastro REAIS do repositório: lê a lista, sai 0 e lista os endereços de reserva", async () => {
  const real = lerPolitica();
  const mundo = {};
  for (const d of real.enderecosDeReserva)
    mundo[d] = loja(SHA_NOVO, REF_IKCOUS, "IKCOUS");
  for (const e of real.enderecosEsperados)
    mundo[e.dominio] = { redireciona: e.para };
  const r = await rodarMain([], { fetchImpl: fetchDe(mundo) });
  assertEquals(r.codigo, 0);
  for (const d of real.enderecosDeReserva) assertStringIncludes(r.saida, d);
  assertStringIncludes(r.saida, "PARCIAL");
});

// ------------------------------------------------------------------ o que o script NÃO toca

Deno.test("o script não importa o portão de release: só a sonda do conferir-frota e módulos do node", () => {
  const texto = Deno.readTextFileSync(SCRIPT);
  assert(!texto.includes("publicar-release"), "citou o portão de release");
  assert(!texto.includes("orquestrar-release"));
  const imports = [
    ...texto.matchAll(/^\s*(?:import|\}\s*from)\s[^;]*?["']([^"']+)["']/gm),
  ]
    .map((m) => m[1])
    .concat(
      [...texto.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map(
        (m) => m[1],
      ),
    );
  assert(imports.length > 0, "não achei nenhum import");
  for (const alvo of imports) {
    assert(
      alvo.startsWith("node:") ||
        alvo === "./conferir-frota.mjs" ||
        alvo === "./lojas.cjs",
      `import fora da lista: ${alvo}`,
    );
  }
  // só leitura: nada de escrita fora do resumo do run
  assert(
    !/writeFileSync|unlinkSync|rmSync|execFile|spawn|child_process/.test(texto),
  );
  assert(!/process\.env\.[A-Z_]*(TOKEN|SECRET|KEY)/.test(texto));
});

// ------------------------------------------------------------------ o workflow

Deno.test("workflow situacao-da-frota: sem segredo, só leitura, sem agenda, ações fixadas por SHA, nome único", () => {
  const yaml = Deno.readTextFileSync(WORKFLOW);
  const sem = yaml
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");
  assert(
    !yaml.includes("secrets."),
    "o workflow não pode referenciar secrets.",
  );
  assert(!/^\s*schedule:/m.test(sem), "sem agendamento");
  assert(!/^\s*(push|pull_request\w*):/m.test(sem), "só disparo manual");
  assertStringIncludes(sem, "workflow_dispatch:");
  assertStringIncludes(sem, "permissions:\n  contents: read");
  assert(!/(contents|actions|pull-requests|id-token):\s*write/.test(sem));
  assertStringIncludes(sem, "runs-on: ubuntu-latest");
  assert(!sem.includes("CI_RUNNER"));
  const tetos = [...sem.matchAll(/^\s*timeout-minutes:\s*(\d+)\s*$/gm)].map(
    (m) => Number(m[1]),
  );
  assert(tetos.length >= 1 && tetos.every((t) => t <= 15), `timeout: ${tetos}`);
  // toda ação externa fixada por SHA de 40 hex
  const usos = [...sem.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]);
  assert(usos.length >= 1);
  for (const u of usos)
    assert(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(u), `ação sem SHA: ${u}`);
  // sem instalar nada
  assert(!/npm (install|ci)|yarn|pnpm/.test(sem));
  assertStringIncludes(sem, "node scripts/frota/situacao-da-frota.mjs");
  // sha opcional, validado, e as entradas chegam por env, nunca interpoladas
  assert(!/sha:\s*\n\s+description:[^\n]*\n\s+required: true/.test(sem));
  assertStringIncludes(sem, "[a-fA-F0-9]{40}");
  assertEquals(
    usosDeInputsForaDoEnv(yaml),
    [],
    "inputs só em env:/with:, nunca dentro de run:",
  );
  // o checkout não deixa o token no disco
  const linhasSem = sem.split("\n");
  const iCheckout = linhasSem.findIndex((l) => l.includes("actions/checkout@"));
  assert(iCheckout >= 0, "sem checkout");
  assert(
    linhasSem
      .slice(iCheckout, iCheckout + 4)
      .some((l) => l.trim() === "persist-credentials: false"),
    "checkout sem persist-credentials: false",
  );
  assert(!/--vercel/.test(sem), "o CI não tem o CLI da Vercel logado");
  assertStringIncludes(yaml, "INFORMATIVO");
  // nome único entre todos os workflows
  const nome = /^name:\s*(.+)$/m.exec(sem)[1].trim();
  const dir = join(RAIZ, ".github/workflows");
  let iguais = 0;
  for (const f of Deno.readDirSync(dir)) {
    if (!f.name.endsWith(".yml")) continue;
    const m = /^name:\s*(.+)$/m.exec(Deno.readTextFileSync(join(dir, f.name)));
    if (m && m[1].trim() === nome) iguais++;
  }
  assertEquals(iguais, 1, `o nome "${nome}" repete`);
});

// ------------------------------------------------------------------ texto vindo da rede

/** Varre o workflow: `${{ inputs.* }}` só vale em `chave: valor` de env:/with:, nunca dentro de `run:` (linha ou bloco). */
function usosDeInputsForaDoEnv(yaml) {
  const ruins = [];
  let indentDoRun = -1;
  for (const linha of yaml.split("\n")) {
    if (linha.trimStart().startsWith("#")) continue;
    const indent = linha.length - linha.trimStart().length;
    if (indentDoRun >= 0 && linha.trim() !== "" && indent <= indentDoRun)
      indentDoRun = -1;
    const abreRun = /^([ \t]*)(?:- )?run:[ \t]*(.*)$/.exec(linha);
    const dentroDoRun = indentDoRun >= 0;
    if (abreRun && /^[|>]/.test(abreRun[2].trim())) {
      indentDoRun = abreRun[1].length;
      continue;
    }
    if (!/\$\{\{[^}]*\binputs\./.test(linha)) continue;
    const eAtribuicao =
      /^\s+[A-Za-z_][\w-]*:\s*"?\$\{\{\s*inputs\.\w+\s*\}\}"?\s*$/.test(linha);
    if (dentroDoRun || abreRun || !eAtribuicao) ruins.push(linha.trim());
  }
  return ruins;
}

Deno.test("workflow: a varredura de inputs pega interpolação dentro de run: em bloco (mutante)", () => {
  const yaml = Deno.readTextFileSync(WORKFLOW);
  assertEquals(usosDeInputsForaDoEnv(yaml), []);
  const mutante = yaml.replace(
    "          args=()\n",
    '          args=()\n          args+=(--sha "${{ inputs.sha }}")\n',
  );
  assert(mutante !== yaml, "o mutante não se aplicou");
  assertEquals(usosDeInputsForaDoEnv(mutante), [
    'args+=(--sha "${{ inputs.sha }}")',
  ]);
  const umaLinha = yaml.replace(
    "node scripts/frota/situacao-da-frota.mjs",
    "node scripts/frota/situacao-da-frota.mjs --sha ${{ inputs.sha }}",
  );
  assertEquals(usosDeInputsForaDoEnv(umaLinha).length, 1);
  const persist = yaml.replace("persist-credentials: false", "x: y");
  assert(!/persist-credentials: false/.test(persist));
});

const PAYLOAD_LINK =
  "<script>alert(1)</script>[x](http://evil.example/a)![i](http://evil.example/i.png)";
const PAYLOAD_HEADER =
  "![t](http://evil.example/p.png)[click](http://evil.example)";
const PAYLOAD_LOG = "x\r::error::boom\r::add-mask::abc";
const PAYLOAD_SEPARADOR = "a\u2028b\u2029c::warning::d";
const PAYLOAD_GIGANTE = "A".repeat(5000);

/** Nada que o GitHub renderize ou interprete pode chegar cru ao resumo nem ao log. */
function assertLimpo(texto, rotulo) {
  const proibidos = [
    [
      // biome-ignore lint/suspicious/noControlCharactersInRegex: o teste procura exatamente esses caracteres.
      /[\u0000-\u0009\u000b-\u001f\u007f\u0085\u2028\u2029]/,
      "caractere de controle ou separador",
    ],
    [/\]\(/, "link markdown"],
    [/!\[/, "imagem markdown"],
    [/[<>]/, "html"],
    [/:\/\//, "url"],
    [/::/, "comando de workflow"],
    [/A{200}/, "texto sem limite de tamanho"],
    [/\[[^\]]*\]/, "colchetes"],
    [/www\./i, "www. (o GitHub transforma em link clicável)"],
  ];
  for (const [re, o] of proibidos)
    assert(
      !re.test(texto),
      `${rotulo}: ${o} chegou cru: ${re.exec(texto)?.[0]?.slice(0, 80)}`,
    );
  assert(texto.length < 6000, `${rotulo}: saída enorme (${texto.length})`);
}

Deno.test("texto hostil vindo da rede não chega cru ao resumo nem ao stdout (version.json, caderneta, erro de rede, 5 mil caracteres)", async () => {
  const mundo = mundoBase();
  // codeVersion malicioso: fora do contrato
  mundo[D_SAVY] = {
    sha: SHA_NOVO,
    codeVersion: "1.5.260",
    versaoExtra: { codeVersion: PAYLOAD_LINK },
    pagina: loja(SHA_NOVO, REF_SAVY, "Savy").pagina,
  };
  // caderneta hostil com a versão em dia: cai no ramo "página respondeu ..."
  mundo[D_ADORMECIDA] = loja(SHA_NOVO, REF_ADORMECIDA, "X");
  mundo[D_ADORMECIDA].pagina.headers = {
    "x-ikcous-caderneta": PAYLOAD_HEADER,
    "x-ikcous-porteiro": "ok",
  };
  // erro de rede com \r, ::, separadores unicode e 5 mil caracteres
  mundo[D_ENCERRADA] = { erroDeRede: PAYLOAD_LOG };
  mundo[D_BANCO] = { erroDeRede: PAYLOAD_SEPARADOR };
  mundo[D_MORTO] = { erroDeRede: PAYLOAD_GIGANTE };
  // codeVersion gigante e sha fora de hex: nada de cru no "Front"
  mundo[D_MANUTENCAO] = {
    sha: SHA_NOVO,
    codeVersion: "1.5.260",
    versaoExtra: { codeVersion: PAYLOAD_GIGANTE, codeSha: PAYLOAD_LINK },
    pagina: loja(SHA_NOVO, REF_SAVY, "Savy").pagina,
  };
  const dir = await Deno.makeTempDir();
  try {
    const resumo = join(dir, "resumo.md");
    const r = await rodarMain(
      [],
      {
        fetchImpl: fetchDe(mundo),
        lerPolitica: () => politica(),
        refCanario: REF_IKCOUS,
      },
      { GITHUB_STEP_SUMMARY: resumo },
    );
    assertEquals(r.codigo, 0);
    const gravado = await Deno.readTextFile(resumo);
    // A única linha com "::" que o stdout pode ter é o aviso FIXO de NÃO LIDOS
    // (texto nosso, exatamente uma vez, e nunca no resumo do run).
    const linhasDoLog = r.saida.split("\n");
    assertEquals(linhasDoLog.filter((l) => l === AVISO_NAO_LIDOS).length, 1);
    const saidaSemAviso = linhasDoLog
      .filter((l) => l !== AVISO_NAO_LIDOS)
      .join("\n");
    assertLimpo(saidaSemAviso, "stdout");
    assertLimpo(gravado, "resumo");
    assertLimpo(r.erro, "stderr");
    // cada linha do que foi pro log começa com texto nosso, nunca com "::"
    for (const linha of saidaSemAviso.split("\n"))
      assert(!linha.trimStart().startsWith("::"), linha);
    // o "Front" do codeVersion hostil é "?" e a linha continua sendo uma linha de tabela
    const linhaSavy = r.saida.split("\n").find((l) => l.includes(D_SAVY));
    assert(linhaSavy.startsWith("| "), linhaSavy);
    assertEquals(linhaSavy.split(" | ").length, 3, linhaSavy);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("codeVersion só aparece no Front se parecer versão (começa por número, até 40 caracteres); sha só se for 40 hex", () => {
  const sonda = (versao) => ({
    dominio: D_SAVY,
    versao,
    ficha: null,
    errosPagina: [],
    amostras: [],
  });
  const front = (versao) =>
    classificarSituacao(sonda(versao), { referenciaSha: SHA_NOVO }).front;
  assertEquals(
    front({ codeVersion: "1.5.260-rc+1", codeSha: SHA_NOVO }),
    "1.5.260-rc+1 (a158075)",
  );
  assertEquals(
    front({ codeVersion: PAYLOAD_LINK, codeSha: SHA_NOVO }),
    "? (a158075)",
  );
  assertEquals(
    front({ codeVersion: PAYLOAD_GIGANTE, codeSha: SHA_NOVO }),
    "? (a158075)",
  );
  assertEquals(
    front({ codeVersion: "1.5.260", codeSha: PAYLOAD_LINK }),
    "1.5.260 (?)",
  );
  assertEquals(front({ codeVersion: 12, codeSha: SHA_NOVO }), "? (a158075)");
});

Deno.test("coluna Front: codeVersion com cara de domínio ou 'www.' não aparece cru (o GitHub autolinka)", () => {
  const sonda = (codeVersion) => ({
    dominio: D_SAVY,
    versao: { codeVersion, codeSha: SHA_NOVO },
    ficha: null,
    errosPagina: [],
    amostras: [],
  });
  const front = (codeVersion) =>
    classificarSituacao(sonda(codeVersion), { referenciaSha: SHA_NOVO }).front;
  // não é versão (não começa por número): vira "?"
  for (const hostil of [
    "www.evil.com",
    "WWW.EVIL.COM",
    "Www.Evil.com",
    "a.b.com",
    "evil.com",
    "foo.example.org",
  ]) {
    assertEquals(front(hostil), "? (a158075)", hostil);
  }
  // versão válida com sufixo hostil: o "www." do sufixo é neutralizado
  const comSufixo = front("1.5.260-www.evil.com");
  assert(!/www\./i.test(comSufixo), comSufixo);
  // e o que é versão de verdade continua igual
  assertEquals(front("1.5.260"), "1.5.260 (a158075)");
  assertEquals(front("1.5.260-rc+1"), "1.5.260-rc+1 (a158075)");
  assertEquals(front("1.5.260-rc.1"), "1.5.260-rc.1 (a158075)");
});

Deno.test("quadro inteiro: codeVersion 'www.evil.com' não deixa 'www.' em nenhuma coluna da linha da loja", async () => {
  for (const hostil of ["www.evil.com", "WWW.EVIL.COM", "a.b.com"]) {
    const mundo = mundoBase();
    mundo[D_SAVY] = loja(SHA_VELHO, REF_SAVY, "Savy", { codeVersion: hostil });
    const r = await rodarSituacao(mundo);
    const linha = r.quadro.split("\n").find((x) => x.includes(D_SAVY));
    assert(linha, `linha da loja ausente para ${hostil}`);
    assert(!/www\./i.test(linha), linha);
  }
});

Deno.test("main: mensagem de erro com \\r e :: também sai saneada (política ilegível, argumento desconhecido)", async () => {
  const a = await rodarMain([], {
    lerPolitica: () => {
      throw new Error(PAYLOAD_LOG + PAYLOAD_LINK);
    },
    refCanario: REF_IKCOUS,
  });
  assertEquals(a.codigo, 1);
  assertLimpo(a.erro, "stderr (política)");
  const b = await rodarMain([`::error::${PAYLOAD_LOG}`], {});
  assertEquals(b.codigo, 2);
  assert(!b.erro.includes("::error::"), b.erro);
  assert(!/[\r\u2028]/.test(b.erro));
});

Deno.test("main: a falha DENTRO da leitura da frota (depois da política lida) sai saneada no stderr, sai 1 e não imprime nem grava quadro", async () => {
  const hostil = [
    PAYLOAD_LOG,
    PAYLOAD_LINK,
    // montada em partes: o secretlint do repositório barra a sequência inteira em arquivo
    ` www.evil.com ${["sb", "secret", "ABCDEFGHIJKLMNOPQRSTUVWX"].join("_")} `,
    PAYLOAD_SEPARADOR,
    PAYLOAD_GIGANTE,
  ].join("");
  // Duas causas reais de lançar de dentro de situacaoDaFrota, as duas com a mensagem
  // hostil: (a) padrão de preview da política que não compila (o RegExp repete o
  // padrão na mensagem), (b) leitura de um campo da política que estoura.
  const politicaComRegexQuebrada = () =>
    politica({ aliasesDePreview: [`${hostil}(`] });
  const politicaComCampoQueEstoura = () => {
    const p = politica();
    Object.defineProperty(p, "lojasQueNuncaDormem", {
      get() {
        throw new Error(hostil);
      },
    });
    return p;
  };
  const dir = await Deno.makeTempDir();
  try {
    for (const [causa, lerPol] of [
      ["regex quebrada", politicaComRegexQuebrada],
      ["campo que estoura", politicaComCampoQueEstoura],
    ]) {
      // controle: a mensagem CRUA tem mesmo o texto hostil (senão o teste seria vazio)
      let crua = "";
      try {
        await situacaoDaFrota(lerPol(), {
          fetchImpl: fetchDe(mundoBase()),
          esperar,
          refCanario: REF_IKCOUS,
        });
      } catch (e) {
        crua = String(e.message);
      }
      assertStringIncludes(crua, "::error::", `${causa}: controle`);
      assertStringIncludes(crua, "www.evil.com", `${causa}: controle`);

      const resumo = join(dir, `resumo-${causa.replaceAll(" ", "-")}.md`);
      const r = await rodarMain(
        [],
        {
          fetchImpl: fetchDe(mundoBase()),
          lerPolitica: lerPol,
          refCanario: REF_IKCOUS,
        },
        { GITHUB_STEP_SUMMARY: resumo },
      );
      assertEquals(r.codigo, 1, causa);
      assertStringIncludes(r.erro, "não consegui ler a lista de lojas", causa);
      assertLimpo(r.erro, `stderr (${causa})`);
      assert(!/[\r\u2028\u2029]/.test(r.erro), causa);
      assert(!/::/.test(r.erro), `${causa}: :: no stderr`);
      assert(!/www\./i.test(r.erro), `${causa}: www. no stderr`);
      assertEquals(r.saida, "", `${causa}: nenhum quadro no stdout`);
      // nada gravado no resumo do run
      let gravou = true;
      try {
        await Deno.stat(resumo);
      } catch {
        gravou = false;
      }
      assertEquals(gravou, false, `${causa}: resumo não deveria existir`);
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("limparTextoDaRede: 'www.' vira 'www ' em qualquer caixa e em todas as ocorr\u00eancias (o GitHub autolinka www.x.com)", () => {
  assertEquals(limparTextoDaRede("www.evil.com"), "www evil.com");
  assertEquals(
    limparTextoDaRede("WWW.Evil.com e Www.outro.com"),
    "www Evil.com e www outro.com",
  );
});

Deno.test("codeVersion 'www.evil.com' em 'version.json fora do contrato' n\u00e3o vira link clic\u00e1vel no quadro", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = {
    sha: SHA_NOVO,
    codeVersion: "1.5.260",
    versaoExtra: { codeVersion: "www.evil.com" },
    pagina: loja(SHA_NOVO, REF_SAVY, "Savy").pagina,
  };
  const r = await rodarSituacao(mundo);
  const l = ler(r, D_SAVY);
  assertStringIncludes(l.estado, "version.json fora do contrato");
  assertStringIncludes(l.estado, "www evil.com");
  // a coluna "Estado" (a 3ª) não leva "www." cru; a coluna "Front" é outro caminho
  const linha = r.quadro.split("\n").find((x) => x.includes(D_SAVY));
  const estadoNoQuadro = linha.split(" | ")[2];
  assertStringIncludes(estadoNoQuadro, "www evil.com");
  assert(!/www\./i.test(estadoNoQuadro), estadoNoQuadro);
});

Deno.test("version.json n\u00e3o lido com a p\u00e1gina respondendo: o erro vindo da rede sai saneado (Markdown, HTML, ::)", async () => {
  const hostil =
    "[x](http://evil.example/a)![i](http://evil.example/i.png)<img src=x onerror=alert(1)>";
  const mundo = mundoBase();
  const doMundo = fetchDe(mundo);
  // s\u00f3 o version.json do Savy falha, com a mensagem hostil; a p\u00e1gina dele responde
  const fetchImpl = (url, init) => {
    const u = new URL(url);
    if (u.hostname === D_SAVY && u.pathname === "/version.json") {
      const erro = new TypeError("fetch failed");
      erro.cause = { message: hostil };
      return Promise.reject(erro);
    }
    return doMundo(url, init);
  };
  const r = await rodarSituacao(mundo, { fetchImpl });
  const l = ler(r, D_SAVY);
  assertEquals(l.grupo, "sem-resposta");
  assertStringIncludes(l.estado, "version.json n\u00e3o lido");
  assertStringIncludes(l.estado, "p\u00e1gina HTTP 200");
  assertLimpo(r.quadro, "quadro");
});

Deno.test("main: argumento desconhecido hostil sai saneado no stderr (sem ::, link Markdown nem \\r)", async () => {
  const r = await rodarMain(
    [
      "::error::\r::add-mask::abc[x](http://evil.example/a)![i](http://evil.example/i.png)",
    ],
    {},
  );
  assertEquals(r.codigo, 2);
  // a 2\u00aa linha \u00e9 o texto de uso, que \u00e9 nosso e tem colchetes de prop\u00f3sito
  const [mensagem, uso] = r.erro.split("\n");
  assertStringIncludes(mensagem, "argumento desconhecido");
  assertLimpo(mensagem, "stderr (argumento)");
  assertStringIncludes(uso, "Uso:");
});

Deno.test("main: falha ao gravar o resumo com texto hostil na mensagem sai saneada e n\u00e3o derruba a leitura", async () => {
  const dir = await Deno.makeTempDir();
  try {
    // o caminho n\u00e3o existe: o erro do sistema repete o caminho na mensagem
    const resumo = join(dir, "nao-existe", `${PAYLOAD_LOG}${PAYLOAD_LINK}.md`);
    const r = await rodarMain(
      [],
      {
        fetchImpl: fetchDe(mundoBase()),
        lerPolitica: () => politica(),
        refCanario: REF_IKCOUS,
      },
      { GITHUB_STEP_SUMMARY: resumo },
    );
    assertEquals(r.codigo, 0);
    assertStringIncludes(r.erro, "n\u00e3o consegui gravar o resumo do run");
    assertLimpo(r.erro, "stderr (resumo)");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("o programa: erro inesperado com texto hostil sai saneado no stderr e com c\u00f3digo 2", async () => {
  const dir = await Deno.makeTempDir();
  try {
    // Roda o script de verdade (a guarda do fim do arquivo s\u00f3 dispara como programa).
    // Sem rede (fetch recusa), sem esperar de verdade, e o console.log do quadro estoura
    // com a mensagem hostil: \u00e9 o caminho do "erro inesperado".
    const hostil = `${PAYLOAD_LOG}${PAYLOAD_LINK}${PAYLOAD_GIGANTE}`;
    const entrada = join(dir, "entrada.mjs");
    await Deno.writeTextFile(
      entrada,
      [
        `import { pathToFileURL } from "node:url";`,
        `globalThis.fetch = () => Promise.reject(new TypeError("fetch failed"));`,
        "globalThis.setTimeout = (f, _ms, ...a) => { queueMicrotask(() => f(...a)); return 0; };",
        `console.log = () => { throw new Error(${JSON.stringify(hostil)}); };`,
        `process.argv[1] = ${JSON.stringify(SCRIPT)};`,
        `await import(pathToFileURL(${JSON.stringify(SCRIPT)}).href);`,
      ].join("\n"),
    );
    const r = await new Deno.Command("node", {
      args: [entrada],
      cwd: RAIZ,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    const erro = dec.decode(r.stderr);
    assertEquals(r.code, 2, erro);
    assertStringIncludes(erro, "erro inesperado:");
    assertLimpo(erro, "stderr (erro inesperado)");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// ------------------------------------------------------------------ lacunas de borda

Deno.test("503 SEM marcador em endereço não declarado, com versão velha, não é 'atrás'", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = {
    sha: SHA_VELHO,
    codeVersion: "1.5.100",
    pagina: {
      status: 503,
      headers: { "x-ikcous-caderneta": "hit" },
      corpo: "<html><head><title>Vercel</title></head><body></body></html>",
    },
  };
  const r = await rodarSituacao(mundo);
  assertEquals(ler(r, D_SAVY).grupo, "sem-resposta");
  assertStringIncludes(ler(r, D_SAVY).estado, "manutenção");
  assertStringIncludes(ler(r, D_SAVY).front, "1.5.100");
});

Deno.test("versão igual com as amostras da página divergindo vai para o 3º bloco, não 'em dia'", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = {
    sha: SHA_NOVO,
    codeVersion: "1.5.260",
    pagina: (n) => loja(SHA_NOVO, REF_SAVY, `Savy ${n}`).pagina,
  };
  const r = await rodarSituacao(mundo);
  assertEquals(ler(r, D_SAVY).grupo, "sem-resposta");
  assertStringIncludes(ler(r, D_SAVY).estado, "divergem");
});

Deno.test("version.json fora do contrato NÃO conta como 'atrás', mesmo com sha diferente", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = {
    ...loja(SHA_VELHO, REF_SAVY, "Savy"),
    versaoExtra: { promotable: false },
  };
  const r = await rodarSituacao(mundo);
  assertEquals(ler(r, D_SAVY).grupo, "sem-resposta");
  assertStringIncludes(ler(r, D_SAVY).estado, "fora do contrato");
});

Deno.test("domínio declarado como redirecionamento que deixou de dar 308 e serve versão velha não é 'atrás'", async () => {
  const mundo = mundoBase();
  mundo[D_PROPRIO] = loja(SHA_VELHO, REF_SAVY, "Savy");
  const r = await rodarSituacao(mundo);
  assertEquals(ler(r, D_PROPRIO).grupo, "sem-resposta");
  assertStringIncludes(ler(r, D_PROPRIO).estado, "não respondeu 308");
  assertStringIncludes(ler(r, D_PROPRIO).estado, "200");
});

Deno.test("montarQuadro: última barreira — mesmo texto cru em loja/estado/front sai sem controle, sem separador e sem '::'", () => {
  const q = montarQuadro({
    linhas: [
      {
        dominio: "x.vercel.app",
        loja: PAYLOAD_LOG,
        grupo: "sem-resposta",
        estado: `${PAYLOAD_SEPARADOR}\r\n::error::fim`,
        front: "\u0007::debug::x",
      },
    ],
    referencia: { sha: SHA_NOVO, origem: "informada" },
    inventario: { dominios: ["x.vercel.app"], origem: "reserva" },
  });
  assertLimpo(q, "montarQuadro");
  for (const linha of q.split("\n"))
    assert(!linha.trimStart().startsWith("::"), linha);
  // a linha da tabela continua sendo UMA linha com 3 células
  const linhaDaTabela = q.split("\n").find((l) => l.startsWith("| x"));
  assert(linhaDaTabela?.endsWith(" |"), linhaDaTabela);
});

// ------------------------------------------------------------------ NÃO LIDOS (T1)

/** Política só com os endereços pedidos (todos como loja, sem papel declarado). */
const politicaCom = (...dominios) =>
  politica({ enderecosEsperados: [], enderecosDeReserva: dominios });

const linhasComWarning = (saida) =>
  saida.split("\n").filter((l) => l.includes("::warning::"));

Deno.test("NÃO LIDOS: 3 endereços com 1 sem resposta abrem com a contagem antes da 1ª tabela e dão UM ::warning:: de texto fixo", async () => {
  const mundo = mundoBase();
  // a causa do erro vem da rede e é hostil: não pode aparecer no aviso
  mundo[D_MORTO] = { erroDeRede: "EVIL::error::boom" };
  const r = await rodarMain([], {
    fetchImpl: fetchDe(mundo),
    lerPolitica: () => politicaCom(D_IKCOUS, D_SAVY, D_MORTO),
    refCanario: REF_IKCOUS,
  });
  assertEquals(r.codigo, 0, "o exit code segue 0");
  const iLinha = r.saida.indexOf("Endereços: 3 · lidos: 2 · NÃO LIDOS: 1");
  const iTabela = r.saida.indexOf("| Loja |");
  assert(iLinha >= 0, `sem a linha de contagem:\n${r.saida.slice(0, 400)}`);
  assert(iTabela > iLinha, "a contagem vem antes da primeira tabela");
  const avisos = linhasComWarning(r.saida);
  assertEquals(avisos.length, 1, avisos.join(" // "));
  assertEquals(avisos[0], AVISO_NAO_LIDOS);
  assert(avisos[0].startsWith("::warning::"));
  for (const vindoDaRede of [D_MORTO, "EVIL", "boom", "fetch failed"])
    assert(!avisos[0].includes(vindoDaRede), avisos[0]);
});

Deno.test("NÃO LIDOS (controle): todos lidos não dão aviso e a linha mostra zero", async () => {
  const r = await rodarMain([], {
    fetchImpl: fetchDe(mundoBase()),
    lerPolitica: () => politicaCom(D_IKCOUS, D_SAVY),
    refCanario: REF_IKCOUS,
  });
  assertEquals(r.codigo, 0);
  assertStringIncludes(r.saida, "Endereços: 2 · lidos: 2 · NÃO LIDOS: 0");
  assertEquals(linhasComWarning(r.saida).length, 0);
});

Deno.test("NÃO LIDOS: loja adormecida ou encerrada por decisão NÃO conta", async () => {
  const r = await rodarMain([], {
    fetchImpl: fetchDe(mundoBase()),
    lerPolitica: () => politicaCom(D_IKCOUS, D_ADORMECIDA, D_ENCERRADA),
    refCanario: REF_IKCOUS,
  });
  assertStringIncludes(r.saida, "Endereços: 3 · lidos: 3 · NÃO LIDOS: 0");
  assertEquals(linhasComWarning(r.saida).length, 0);
});

Deno.test("NÃO LIDOS: 'version.json não lido' conta", async () => {
  const mundo = mundoBase();
  mundo[D_SAVY] = loja(SHA_NOVO, REF_SAVY, "Savy", { semVersao: true });
  const r = await rodarSituacao(mundo, {}, politicaCom(D_IKCOUS, D_SAVY));
  assert(ler(r, D_SAVY).estado.startsWith("version.json não lido"));
  assertStringIncludes(r.quadro, "Endereços: 2 · lidos: 1 · NÃO LIDOS: 1");
  assertEquals(r.naoLidos, 1);
});

/** fetch em que o version.json responde e a página "/" nunca (o porteiro caiu). */
const semPagina = (mundo) => {
  const baixo = fetchDe(mundo);
  return (url, init) =>
    new URL(url).pathname === "/version.json"
      ? baixo(url, init)
      : Promise.reject(new TypeError("fetch failed"));
};

Deno.test("NÃO LIDOS: version.json responde mas a página não — 3 endereços, NÃO LIDOS: 3 e UM ::warning::", async () => {
  const ds = ["l1.vercel.app", "l2.vercel.app", "l3.vercel.app"];
  const mundo = {};
  for (const d of ds) mundo[d] = loja(SHA_NOVO, REF_SAVY, "L");
  const r = await rodarMain(["--sha", SHA_NOVO], {
    fetchImpl: semPagina(mundo),
    lerPolitica: () => politicaCom(...ds),
    refCanario: REF_IKCOUS,
  });
  assertEquals(r.codigo, 0);
  assertStringIncludes(r.saida, "Endereços: 3 · lidos: 0 · NÃO LIDOS: 3");
  assertStringIncludes(r.saida, "versão em dia, mas a página não respondeu");
  assertEquals(linhasComWarning(r.saida), [AVISO_NAO_LIDOS]);
});

Deno.test("NÃO LIDOS: domínio próprio declarado que não respondeu 308 conta (frota de 3 com 1 assim)", async () => {
  const mundo = mundoBase();
  mundo[D_PROPRIO] = { derruba: true };
  const pol = politica({
    enderecosEsperados: [
      { dominio: D_PROPRIO, estado: "redirecionamento", para: D_IKCOUS },
    ],
    enderecosDeReserva: [D_IKCOUS, D_SAVY],
  });
  const r = await rodarMain([], {
    fetchImpl: fetchDe(mundo),
    lerPolitica: () => pol,
    refCanario: REF_IKCOUS,
  });
  assertStringIncludes(r.saida, "Endereços: 3 · lidos: 2 · NÃO LIDOS: 1");
  assertStringIncludes(r.saida, "não respondeu 308");
  assertEquals(linhasComWarning(r.saida), [AVISO_NAO_LIDOS]);
});

Deno.test("NÃO LIDOS: o critério é 'está em sem resposta, e não é decisão provada' — adormecida, encerrada, banco fora, manutenção e 308 respondido NÃO contam", async () => {
  // mundoBase: só o D_MORTO (derruba) não foi lido; o resto é decisão ou loja lida
  const r = await rodarSituacao(mundoBase());
  const naoLidos = r.linhas.filter(naoFoiLida).map((l) => l.dominio);
  assertEquals(naoLidos, [D_MORTO]);
  for (const d of [D_ADORMECIDA, D_ENCERRADA, D_BANCO, D_MANUTENCAO, D_PROPRIO])
    assertEquals(ler(r, d).grupo, "sem-resposta", d);
  assertEquals(r.naoLidos, 1);
  // todo estado que cai em "sem resposta" e NÃO é decisão conta, qualquer texto
  const l = { grupo: "sem-resposta", estado: "texto novo qualquer" };
  assert(naoFoiLida(l));
  assert(!naoFoiLida({ ...l, lida: true }));
  assert(!naoFoiLida({ grupo: "em-dia", estado: "em dia" }));
  assert(!naoFoiLida({ grupo: "atras", estado: "atrás: x" }));
});

Deno.test("NÃO LIDOS: manutenção declarada SEM resposta conta; com a página 503 respondida, é decisão e não conta", async () => {
  const pol = politica({
    enderecosEsperados: [{ dominio: D_MANUTENCAO, estado: "manutencao" }],
    enderecosDeReserva: [D_IKCOUS],
  });
  const muda = mundoBase();
  muda[D_MANUTENCAO] = { derruba: true };
  const a = await rodarSituacao(muda, {}, pol);
  assertStringIncludes(ler(a, D_MANUTENCAO).estado, "sem resposta");
  assertEquals(a.naoLidos, 1);
  const b = await rodarSituacao(mundoBase(), {}, pol);
  assertStringIncludes(ler(b, D_MANUTENCAO).estado, "HTTP 503");
  assertEquals(b.naoLidos, 0);
});

// ------------------------------------------------------------------ prazo global do quadro (T2)

const TEXTO_DO_PRAZO = "sem resposta: prazo do quadro esgotado";
const dominioN = (i) => `loja${String(i).padStart(2, "0")}.vercel.app`;
const quarenta = Array.from({ length: 40 }, (_, i) => dominioN(i + 1));

/**
 * Relógio falso que SALTA para depois do prazo quando o fetch de baixo é
 * chamado pela 1ª vez para o endereço de número `noEndereco` (1-based, na ordem
 * em que os endereços aparecem). Conta o que ainda chegou ao fetch e ao
 * esperar com o prazo já estourado: com o wrapper certo, tem de ser ZERO.
 */
function prazoFalso({ prazoMs, noEndereco, fetchDeBaixo }) {
  const estado = {
    agora: 0,
    vistos: [],
    fetchDepoisDoPrazo: 0,
    esperarDepoisDoPrazo: 0,
    fetchTotal: 0,
    esperarTotal: 0,
  };
  const estourou = () => estado.agora >= prazoMs;
  return {
    estado,
    relogio: () => estado.agora,
    fetchImpl: (url, init) => {
      if (estourou()) estado.fetchDepoisDoPrazo++;
      estado.fetchTotal++;
      const host = new URL(url).hostname;
      if (!estado.vistos.includes(host)) estado.vistos.push(host);
      if (estado.vistos.length === noEndereco && !estourou())
        estado.agora = prazoMs + 1;
      return fetchDeBaixo(url, init);
    },
    esperar: async () => {
      if (estourou()) estado.esperarDepoisDoPrazo++;
      estado.esperarTotal++;
    },
  };
}

const naoRespondeNunca = () => {
  const erro = new Error("The signal has timed out");
  erro.name = "TimeoutError";
  return Promise.reject(erro);
};

Deno.test("prazo: o padrão é 8 minutos e deixa folga dentro do teto de 15 min do workflow", () => {
  assertEquals(PRAZO_DO_QUADRO_MS, 480000);
  assert(PRAZO_DO_QUADRO_MS + 120000 <= 15 * 60 * 1000);
});

Deno.test("prazo: 40 endereços que não respondem, relógio passa do prazo no 10º — o resto NÃO chama o fetch, NÃO dorme e vira 'prazo do quadro esgotado'", async () => {
  const f = prazoFalso({
    prazoMs: 480000,
    noEndereco: 10,
    fetchDeBaixo: naoRespondeNunca,
  });
  const r = await situacaoDaFrota(politicaCom(...quarenta), {
    refCanario: REF_IKCOUS,
    sha: SHA_NOVO,
    fetchImpl: f.fetchImpl,
    esperar: f.esperar,
    relogio: f.relogio,
    prazoMs: 480000,
  });
  assertEquals(f.estado.fetchDepoisDoPrazo, 0, "fetch chamado após o prazo");
  assertEquals(f.estado.esperarDepoisDoPrazo, 0, "dormiu após o prazo");
  assertEquals(r.linhas.length, 40);
  // nenhum endereço aparece como atrás nem em dia
  assertEquals(r.linhas.filter((l) => l.grupo !== "sem-resposta").length, 0);
  assert(r.linhas.every((l) => l.estado.startsWith("sem resposta:")));
  // do 10º em diante ninguém chegou a ser sondado: todos são "prazo"
  const doPrazo = r.linhas.filter((l) => l.estado === TEXTO_DO_PRAZO);
  assert(doPrazo.length >= 31, `só ${doPrazo.length} do prazo`);
  for (const d of f.estado.vistos.slice(9))
    assertEquals(ler(r, d).estado, TEXTO_DO_PRAZO, d);
  for (const d of quarenta.filter((x) => !f.estado.vistos.includes(x)))
    assertEquals(ler(r, d).estado, TEXTO_DO_PRAZO, d);
  // a economia é real: sem o prazo seriam ~12 pedidos por endereço
  assert(f.estado.fetchTotal < 40 * 4, `fetch demais: ${f.estado.fetchTotal}`);
  // o NÃO LIDOS conta todos eles, e o quadro SAI
  assertEquals(r.naoLidos, 40);
  assertStringIncludes(r.quadro, "Endereços: 40 · lidos: 0 · NÃO LIDOS: 40");
  assertStringIncludes(r.quadro, "## ATRÁS (0)");
  assertStringIncludes(r.quadro, "## EM DIA (0)");
});

Deno.test("prazo: lojas saudáveis cortadas pelo prazo NÃO viram 'em dia' nem 'atrás' e entram no NÃO LIDOS; as lidas antes seguem em dia", async () => {
  const mundo = {};
  for (const d of quarenta) mundo[d] = loja(SHA_NOVO, REF_SAVY, "Loja");
  const f = prazoFalso({
    prazoMs: 480000,
    noEndereco: 10,
    fetchDeBaixo: fetchDe(mundo),
  });
  const r = await situacaoDaFrota(politicaCom(...quarenta), {
    refCanario: REF_IKCOUS,
    sha: SHA_NOVO,
    fetchImpl: f.fetchImpl,
    esperar: f.esperar,
    relogio: f.relogio,
    prazoMs: 480000,
  });
  assertEquals(f.estado.fetchDepoisDoPrazo, 0);
  const emDia = r.linhas.filter((l) => l.grupo === "em-dia");
  const prazo = r.linhas.filter((l) => l.estado === TEXTO_DO_PRAZO);
  assert(emDia.length >= 1, "alguém foi lido antes do prazo");
  assert(prazo.length >= 31, `só ${prazo.length} do prazo`);
  // todo endereço é 100% lido e em dia, ou 100% "prazo": nada no meio
  assertEquals(emDia.length + prazo.length, 40);
  assertEquals(r.linhas.filter((l) => l.grupo === "atras").length, 0);
  for (const l of prazo) assertEquals(l.grupo, "sem-resposta");
  // o NÃO LIDOS de T1 conta os do prazo
  assertEquals(r.naoLidos, prazo.length);
  assertStringIncludes(
    r.quadro,
    `Endereços: 40 · lidos: ${emDia.length} · NÃO LIDOS: ${prazo.length}`,
  );
});

Deno.test("prazo: sem estouro a saída é IDÊNTICA à de antes (prazo grande, relógio parado ou sem opção nenhuma)", async () => {
  const base = await rodarSituacao(mundoBase());
  const grande = await rodarSituacao(mundoBase(), {
    prazoMs: 1e12,
    relogio: () => 0,
  });
  const relogioDeVerdade = await rodarSituacao(mundoBase(), {
    prazoMs: PRAZO_DO_QUADRO_MS,
    relogio: Date.now,
  });
  assertEquals(grande.quadro, base.quadro);
  assertEquals(grande.linhas, base.linhas);
  assertEquals(relogioDeVerdade.quadro, base.quadro);
  assert(!base.quadro.includes("prazo do quadro"));
  assertEquals(
    base.linhas.filter((l) => l.estado === TEXTO_DO_PRAZO).length,
    0,
  );
});

Deno.test("prazo: prazoMs 0 estoura na hora, o quadro ainda sai e ninguém é 'atrás' nem 'em dia'", async () => {
  let chamadas = 0;
  const r = await rodarSituacao(
    mundoBase(),
    {
      prazoMs: 0,
      relogio: () => 0,
      fetchImpl: () => {
        chamadas++;
        return Promise.reject(new TypeError("fetch failed"));
      },
    },
    politicaCom(D_IKCOUS, D_SAVY, D_MORTO),
  );
  assertEquals(chamadas, 0);
  assertEquals(r.naoLidos, 3);
  assert(r.linhas.every((l) => l.estado === TEXTO_DO_PRAZO));
  assert(r.quadro.startsWith(AVISO_INFORMATIVO));
  assertStringIncludes(r.quadro, "## O que NÃO foi conferido");
});

Deno.test("prazo: via main, prazo estourado sai 0, imprime o quadro e UM ::warning:: fixo", async () => {
  const r = await rodarMain([], {
    fetchImpl: fetchDe(mundoBase()),
    lerPolitica: () => politica(),
    refCanario: REF_IKCOUS,
    prazoMs: 0,
    relogio: () => 0,
  });
  assertEquals(r.codigo, 0);
  assertStringIncludes(r.saida, "NÃO LIDOS: 8");
  assertStringIncludes(r.saida, TEXTO_DO_PRAZO);
  assertEquals(linhasComWarning(r.saida), [AVISO_NAO_LIDOS]);
});

Deno.test("prazo: canário lido pela metade (versão e 2 amostras, a 3ª cortada) NÃO vira régua: sem referência, ninguém é 'atrás' nem 'em dia'", async () => {
  const D_A = "a-loja.vercel.app";
  const mundo = {
    [D_A]: loja(SHA_VELHO, REF_SAVY, "Loja A"),
    [D_IKCOUS]: loja(SHA_NOVO, REF_IKCOUS, "IKCOUS"),
  };
  const baixo = fetchDe(mundo);
  let agora = 0;
  const r = await situacaoDaFrota(politicaCom(D_A, D_IKCOUS), {
    refCanario: REF_IKCOUS,
    prazoMs: 480000,
    relogio: () => agora,
    // a 1ª amostra da página do canário tropeça; a pausa de nova tentativa
    // é onde o relógio passa do prazo, e a nova tentativa é recusada
    fetchImpl: (url, init) => {
      const u = new URL(url);
      if (
        u.hostname === D_IKCOUS &&
        u.pathname === "/" &&
        /-1$/.test(u.searchParams.get("t") ?? "")
      )
        return Promise.reject(new TypeError("fetch failed"));
      return baixo(url, init);
    },
    esperar: async () => {
      agora = 480001;
    },
  });
  assertEquals(ler(r, D_IKCOUS).estado, TEXTO_DO_PRAZO);
  assertEquals(r.referencia.sha, null, "a sonda cortada virou régua");
  assertEquals(r.linhas.filter((l) => l.grupo !== "sem-resposta").length, 0);
  assertStringIncludes(ler(r, D_A).estado, "sem referência");
  assertEquals(r.naoLidos, 1);
});

// ------------------------------------------------------------------ comentário do workflow e runbook (T3)

/** A seção do runbook que ensina a ler o quadro (do título até o próximo "## "). */
function secaoDoQuadroNoRunbook() {
  const md = Deno.readTextFileSync(RUNBOOK);
  const inicio = md.indexOf("### Ver a situacao da frota sem o PC");
  assert(inicio >= 0, "o runbook perdeu a seção do quadro da frota");
  const resto = md.slice(inicio + 4);
  const fim = resto.search(/^#{2,3} /m);
  return resto.slice(0, fim < 0 ? undefined : fim);
}

Deno.test("runbook: o quadro explica NÃO LIDOS, o tempo (não medido), o que ele não vê e que o sha é a referência", () => {
  const secao = secaoDoQuadroNoRunbook();
  assertStringIncludes(secao, "NÃO LIDOS");
  // NÃO LIDOS é incerteza, nunca "em dia"
  assert(/incerteza/i.test(secao), "NÃO LIDOS é incerteza");
  assert(/nunca[^.]*em dia/i.test(secao), 'NÃO LIDOS nunca é "em dia"');
  // a definição REAL: inclui página sem resposta com a versão lida
  assert(/p[áa]gina n[ãa]o respondeu/.test(secao), "definição de NÃO LIDOS");
  // a estimativa de tempo não pode passar por medida
  assertStringIncludes(secao, "300");
  assert(/n[ãa]o medid/i.test(secao), "a estimativa de tempo é 'não medido'");
  // o que o quadro não vê
  assert(/banco/i.test(secao) && /functions/i.test(secao));
  // sempre o sha da release como referência
  assert(/sempre[^.]*`sha`/i.test(secao), "informe SEMPRE o sha da release");
  assertStringIncludes(secao, "canário");
  // o texto antigo de "1 a 3 minutos" não sobrevive: era promessa sem medida
  assert(!secao.includes("1 a 3 minutos"));
});

Deno.test("workflow: o comentário não diz mais 'lista curta', conta do prazo e de NÃO LIDOS; o teto de 15 min fica", () => {
  const yaml = Deno.readTextFileSync(WORKFLOW);
  assert(!/lista de reserva [ée] curta|poucos endere/i.test(yaml));
  assertStringIncludes(yaml, "NÃO LIDOS");
  assert(/prazo/i.test(yaml), "o comentário fala do prazo do quadro");
  assert(/300/.test(yaml), "o comentário fala de 300 lojas");
  assert(/n[ãa]o medid/i.test(yaml), "tempo de 300 lojas é estimativa");
  const tetos = [...yaml.matchAll(/^\s*timeout-minutes:\s*(\d+)\s*$/gm)].map(
    (m) => Number(m[1]),
  );
  assertEquals(tetos, [15]);
});

Deno.test("prazo: relógio que devolve NaN conta como prazo ESGOTADO (falha para o lado seguro), em qualquer momento da leitura", async () => {
  for (const [rotulo, relogio] of [
    ["sempre NaN", () => Number.NaN],
    [
      "NaN a partir da 2ª leitura",
      (() => {
        let n = 0;
        return () => (n++ === 0 ? 0 : Number.NaN);
      })(),
    ],
  ]) {
    let chamadas = 0;
    const r = await rodarSituacao(
      mundoBase(),
      {
        prazoMs: PRAZO_DO_QUADRO_MS,
        relogio,
        fetchImpl: () => {
          chamadas++;
          return Promise.reject(new TypeError("fetch failed"));
        },
      },
      politicaCom(D_IKCOUS, D_SAVY, D_MORTO),
    );
    assertEquals(chamadas, 0, `${rotulo}: o fetch foi chamado`);
    assert(
      r.linhas.every((l) => l.estado === TEXTO_DO_PRAZO),
      rotulo,
    );
    assertEquals(r.naoLidos, 3, rotulo);
  }
});

Deno.test("prazo: prazoMs inválido (NaN, negativo, texto) é recusado, nunca vira 'sem prazo'", async () => {
  for (const prazoMs of [Number.NaN, -1, "480000", Number.POSITIVE_INFINITY]) {
    let erro = null;
    try {
      await rodarSituacao(mundoBase(), { prazoMs });
    } catch (e) {
      erro = e;
    }
    assert(erro, `prazoMs ${String(prazoMs)} foi aceito`);
  }
});

// ------------------------------------------------------------------ caça de mutantes 3 (02/12): o quadro informativo

/** Uma sonda montada à mão: o que sondarEndereco devolveria, com o version.json lido dentro do contrato. */
const sondaAMao = ({ sha = SHA_NOVO, ficha, ...resto } = {}) => ({
  dominio: "x.vercel.app",
  versao: sha ? JSON.parse(versaoJson(sha)) : null,
  erroVersao: null,
  errosPagina: [],
  amostras: ficha ? [ficha, ficha, ficha] : [],
  redirecionamento: null,
  ficha: ficha ?? null,
  ...resto,
});
const fichaDeLoja = (extra = {}) => ({
  status: 200,
  caderneta: "hit",
  porteiro: "ok",
  titulo: "Loja",
  refs: [REF_SAVY],
  estavel: true,
  ...extra,
});
const classificar = (sonda, extra = {}) =>
  classificarSituacao(sonda, {
    esperado: null,
    referenciaSha: SHA_NOVO,
    nomes: new Map(),
    ...extra,
  });

Deno.test("classificarSituacao: versão em dia e a página SEM resposta fica em sem resposta, sem estourar (mutante Q02)", () => {
  const l = classificar(sondaAMao({ ficha: null }));
  assertEquals(l.grupo, "sem-resposta");
  assertStringIncludes(l.estado, "versão em dia, mas a página não respondeu");
});

Deno.test("classificarSituacao: 'em dia' exige a caderneta HIT; HTTP 200 com caderneta miss ou ausente não é 'em dia' (mutante Q04)", () => {
  for (const caderneta of ["miss", "erro", undefined]) {
    const l = classificar(sondaAMao({ ficha: fichaDeLoja({ caderneta }) }));
    assertEquals(l.grupo, "sem-resposta", String(caderneta));
    assertStringIncludes(l.estado, "caderneta");
  }
  // controle: a mesma página com caderneta hit é 'em dia'
  assertEquals(
    classificar(sondaAMao({ ficha: fichaDeLoja() })).grupo,
    "em-dia",
  );
});

Deno.test("classificarSituacao: loja que ALEGA estar fora do ar fora do contrato (HTTP 200, porteiro adormecida, sem ref válido) é sem resposta, não 'atrás' (mutante Q11)", () => {
  const ficha = fichaDeLoja({
    porteiro: "adormecida",
    estado: "adormecida",
    refPorteiro: "curto",
  });
  const l = classificar(sondaAMao({ sha: SHA_VELHO, ficha }));
  assertEquals(l.grupo, "sem-resposta");
  assertStringIncludes(l.estado, "alega estar fora do ar");
});

Deno.test("classificarSituacao: redirecionamento 308 visto só pela sonda de redirecionamento (página 200) é domínio próprio, nunca 'atrás' (mutante Q14)", () => {
  const l = classificar(
    sondaAMao({
      sha: SHA_VELHO,
      ficha: fichaDeLoja(),
      redirecionamento: { status: 308 },
    }),
  );
  assertEquals(l.grupo, "sem-resposta");
  assertStringIncludes(l.estado, "domínio próprio (redirecionamento 308)");
});

Deno.test("escolherReferencia: SEM refCanario nenhuma sonda serve de régua, nem a de ficha ilegível (mutante Q16)", () => {
  // a ficha ilegível (HTTP 500) dá ref null; null === null não pode virar "canário"
  const ilegivel = sondaAMao({ ficha: fichaDeLoja({ status: 500 }) });
  assertEquals(
    escolherReferencia([ilegivel], { sha: null, refCanario: null }).sha,
    null,
  );
  // controle: com o ref do canário e a ficha dele, vale
  const canario = sondaAMao({ ficha: fichaDeLoja({ refs: [REF_IKCOUS] }) });
  assertEquals(
    escolherReferencia([canario], { sha: null, refCanario: REF_IKCOUS }).sha,
    SHA_NOVO,
  );
});

Deno.test("situacaoDaFrota NUNCA pede a Vercel (o quadro diz que não chama): executor espião de Vercel não é tocado nem com pedirVercel passado (mutante Q22)", async () => {
  let chamadas = 0;
  const espiao = async () => {
    chamadas++;
    return { aliases: [], pagination: { next: null } };
  };
  // com projetoVercel na política, quem pedisse a Vercel chegaria ao executor (sem ele a consulta falharia antes e o espião ficaria mudo)
  const r = await rodarSituacao(
    mundoBase(),
    { executorVercel: espiao, pedirVercel: true },
    politica({ projetoVercel: { id: "prj_X", time: "team_Y" } }),
  );
  assertEquals(chamadas, 0);
  assertEquals(r.inventario.origem, "reserva");
});

Deno.test("montarQuadro: a última barreira cobre também a referência (sha, domínio do canário e motivo), não só as células (mutante Q23)", () => {
  for (const referencia of [
    { sha: PAYLOAD_LOG, origem: "informada" },
    { sha: SHA_NOVO, origem: "canario", dominio: PAYLOAD_SEPARADOR },
    { sha: null, origem: "canario", motivo: `${PAYLOAD_LOG}\r\n::error::fim` },
  ]) {
    const q = montarQuadro({
      linhas: [],
      referencia,
      inventario: { dominios: [], origem: "reserva" },
    });
    assertLimpo(q, JSON.stringify(Object.keys(referencia)));
  }
});
