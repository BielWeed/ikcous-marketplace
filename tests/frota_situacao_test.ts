// @ts-nocheck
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
  classificarSituacao,
  escolherReferencia,
  main,
  montarQuadro,
  situacaoDaFrota,
} from "../scripts/frota/situacao-da-frota.mjs";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const SCRIPT = join(RAIZ, "scripts/frota/situacao-da-frota.mjs");
const WORKFLOW = join(RAIZ, ".github/workflows/situacao-da-frota.yml");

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
  return (url) => {
    const u = new URL(url);
    const e = mundo[u.hostname];
    if (!e || e.derruba) return Promise.reject(new TypeError("fetch failed"));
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
      return Promise.resolve(
        new Response(versaoJson(e.sha, e.codeVersion), { status: 200 }),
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
    return Promise.resolve(
      new Response(e.pagina.corpo, {
        status: e.pagina.status,
        headers: e.pagina.headers,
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
    assertEquals(gravado.trim(), a.saida.trim());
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
  assert(!/run:[^\n]*\$\{\{\s*inputs\./.test(sem));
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
