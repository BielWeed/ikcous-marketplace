// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/exigencia-da-release.mjs — cálculo puro de exigência de backend da release (C7 B1/B2).
 *
 * O QUE ESTES TESTES MEDEM (todas as dependências são dublês; nenhuma rede, CLI nem git real):
 *  - release só de front/docs/testes (migrations, config.toml e código/imports transitivos iguais): vazia === true;
 *  - mudança em supabase/migrations/ (nova ou removida): vazia === false;
 *  - mudança direta em edge function publicável (index.ts ou relativo local): vazia === false;
 *  - mudança transitiva em supabase/functions/_shared/ importado por function publicável: vazia === false;
 *  - mudança apenas em *_test.ts dentro de supabase/functions/ ou em send-order-whatsapp
 *    (não publicável segundo o contrato real de canais-de-backend.json): vazia === true;
 *  - mudança em supabase/config.toml (verify_jwt) de function publicável: vazia === false;
 *  - falha fechada (nunca lança, sempre vazia === false) quando base é null/inválida,
 *    sha é inválido, canais/deps são inválidos ou deps falha/retorna null;
 *  - baseUnicaDaFrota(lojas): retorna o SHA quando todas as lojas ativas servem o mesmo SHA;
 *    retorna null em divergência, loja com 2 SHAs, loja sem SHA, SHA inválido ou lista vazia.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  arquivosEsperados,
  baseUnicaDaFrota,
  classificarExigencia,
  exigenciaDaRelease,
  importsRelativos,
  migrationsDaRelease,
  verifyJwtDoConfig,
} from "../scripts/frota/exigencia-da-release.mjs";
import {
  arquivosEsperados as arquivosEsperadosPortao,
  migrationsDaRelease as migrationsDaReleasePortao,
  verifyJwtDoConfig as verifyJwtDoConfigPortao,
} from "../scripts/frota/publicar-release.mjs";

const BASE = "07a12ddd33aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA = "a1580759629ae0568f76923a0daff6287a21f780";
const OUTRO = "b".repeat(40);
const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";

const CANAIS_REAIS = JSON.parse(
  Deno.readTextFileSync(
    new URL("../scripts/frota/canais-de-backend.json", import.meta.url),
  ),
);

function arvoreBasePadrao() {
  return {
    "supabase/config.toml": [
      'project_id = "cafkrminfnokvgjqtkle"',
      '[functions."criar-pagamento"]',
      "verify_jwt = true",
      '[functions."webhook-mercadopago"]',
      "verify_jwt = false",
      '[functions."send-order-whatsapp"]',
      "verify_jwt = true",
      "",
    ].join("\n"),
    "supabase/functions/criar-pagamento/index.ts": [
      'import { helper } from "./helper.ts";',
      'import { sharedA } from "../_shared/a.ts";',
      "export const handler = () => helper() + sharedA();",
    ].join("\n"),
    "supabase/functions/criar-pagamento/helper.ts":
      'import "../_shared/b.ts";\nexport const helper = () => 1;\n',
    "supabase/functions/criar-pagamento/index_test.ts":
      'Deno.test("ok", () => {});\n',
    "supabase/functions/_shared/a.ts":
      'import { c } from "./sub/c.ts";\nexport const sharedA = () => c;\n',
    "supabase/functions/_shared/b.ts": "export const b = 2;\n",
    "supabase/functions/_shared/sub/c.ts": "export const c = 3;\n",
    "supabase/functions/_shared/a_test.ts": 'Deno.test("a", () => {});\n',
    "supabase/functions/webhook-mercadopago/index.ts": "export const wh = 1;\n",
    "supabase/functions/send-order-whatsapp/index.ts":
      'import "../_shared/so-whatsapp.ts";\nexport const wa = 1;\n',
    "supabase/functions/_shared/so-whatsapp.ts": "export const w = 1;\n",
  };
}

function clonarArvore(arv) {
  return { ...arv };
}

function criarDeps({
  migrationsBase = ["20261190000000_init.sql", "20261192000000_cupons.sql"],
  migrationsSha = ["20261190000000_init.sql", "20261192000000_cupons.sql"],
  funcoesBase = [
    "_shared",
    "criar-pagamento",
    "webhook-mercadopago",
    "send-order-whatsapp",
  ],
  funcoesSha = [
    "_shared",
    "criar-pagamento",
    "webhook-mercadopago",
    "send-order-whatsapp",
  ],
  arvoreBase = arvoreBasePadrao(),
  arvoreSha = arvoreBasePadrao(),
} = {}) {
  const porSha = {
    [BASE]: {
      migrations: migrationsBase,
      funcoes: funcoesBase,
      arquivos: arvoreBase,
    },
    [SHA]: {
      migrations: migrationsSha,
      funcoes: funcoesSha,
      arquivos: arvoreSha,
    },
  };
  return {
    listarMigrationsNoSha: async (s) => porSha[s]?.migrations ?? [],
    listarFuncoesNoSha: async (s) => porSha[s]?.funcoes ?? [],
    lerArquivoNoSha: (s, caminho) => porSha[s]?.arquivos?.[caminho] ?? null,
  };
}

// ------------------------------------------------------------------ contrato com canais-de-backend.json

Deno.test("contrato real de canais-de-backend.json exclui send-order-whatsapp e lista funções publicáveis", () => {
  assertEquals(CANAIS_REAIS.funcoesNaoPublicadas, ["send-order-whatsapp"]);
  for (const ref of [CAF, SAVY]) {
    const canal = CANAIS_REAIS.canais[ref];
    assert(canal, `canal ${ref} ausente`);
    assert(
      !canal.functionsPublicaveis.includes("send-order-whatsapp"),
      `${ref} não pode listar send-order-whatsapp como publicável`,
    );
    assert(canal.functionsPublicaveis.includes("criar-pagamento"));
    assert(canal.functionsPublicaveis.includes("webhook-mercadopago"));
  }
  const funcoesNoDisco = [
    ...Deno.readDirSync(new URL("../supabase/functions", import.meta.url)),
  ]
    .filter((e) => e.isDirectory && e.name !== "_shared")
    .map((e) => e.name)
    .sort();
  const naoPublicadas = new Set(CANAIS_REAIS.funcoesNaoPublicadas);
  for (const fn of funcoesNoDisco) {
    if (naoPublicadas.has(fn)) continue;
    assert(
      CANAIS_REAIS.canais[CAF].functionsPublicaveis.includes(fn),
      `${fn} existe em supabase/functions mas não está em funcoesNaoPublicadas nem em functionsPublicaveis`,
    );
  }
});

// ------------------------------------------------------------------ exigenciaDaRelease

Deno.test("release só de front/docs (base e sha equivalentes no backend) -> vazia: true", async () => {
  const deps = criarDeps();
  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps,
  });
  assertEquals(r, { vazia: true, itens: [] });
});

Deno.test("diferença apenas de CRLF vs LF ou comentário/project_id no config.toml -> vazia: true", async () => {
  const arvoreSha = clonarArvore(arvoreBasePadrao());
  arvoreSha["supabase/functions/criar-pagamento/index.ts"] = arvoreSha[
    "supabase/functions/criar-pagamento/index.ts"
  ].replaceAll("\n", "\r\n");
  arvoreSha["supabase/config.toml"] = arvoreSha["supabase/config.toml"].replace(
    'project_id = "cafkrminfnokvgjqtkle"',
    '# comentário novo\nproject_id = "outro"',
  );
  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha }),
  });
  assertEquals(r, { vazia: true, itens: [] });
});

Deno.test("mudança em supabase/migrations/ (nova ou removida) -> vazia: false", async () => {
  const comNova = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261701000000_nova.sql",
      ],
    }),
  });
  assertEquals(comNova.vazia, false);
  assert(comNova.itens.some((i) => i.includes("20261701000000")));

  const comRemovida = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsSha: ["20261190000000_init.sql"],
    }),
  });
  assertEquals(comRemovida.vazia, false);
  assert(comRemovida.itens.some((i) => i.includes("20261192000000")));
});

Deno.test("mudança direta em edge function publicável (index.ts, helper relativo ou nova function) -> vazia: false", async () => {
  const arvIndex = clonarArvore(arvoreBasePadrao());
  arvIndex["supabase/functions/webhook-mercadopago/index.ts"] =
    "export const wh = 2;\n";
  const rIndex = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvIndex }),
  });
  assertEquals(rIndex.vazia, false);
  assert(rIndex.itens.some((i) => i.includes("webhook-mercadopago")));

  const arvHelper = clonarArvore(arvoreBasePadrao());
  arvHelper["supabase/functions/criar-pagamento/helper.ts"] =
    'import "../_shared/b.ts";\nexport const helper = () => 99;\n';
  const rHelper = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvHelper }),
  });
  assertEquals(rHelper.vazia, false);
  assert(rHelper.itens.some((i) => i.includes("criar-pagamento")));

  const arvNova = clonarArvore(arvoreBasePadrao());
  arvNova["supabase/functions/nova-funcao/index.ts"] = "export const n = 1;\n";
  const rNova = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      funcoesSha: [
        "_shared",
        "criar-pagamento",
        "webhook-mercadopago",
        "send-order-whatsapp",
        "nova-funcao",
      ],
      arvoreSha: arvNova,
    }),
  });
  assertEquals(rNova.vazia, false);
  assert(rNova.itens.some((i) => i.includes("nova-funcao")));
});

Deno.test("mudança transitiva em supabase/functions/_shared/ importado por function publicável -> vazia: false", async () => {
  const arvSub = clonarArvore(arvoreBasePadrao());
  arvSub["supabase/functions/_shared/sub/c.ts"] = "export const c = 999;\n";
  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvSub }),
  });
  assertEquals(r.vazia, false);
  assert(
    r.itens.some(
      (i) => i.includes("criar-pagamento") && i.includes("_shared/sub/c.ts"),
    ),
  );
});

Deno.test("mudança apenas em *_test.ts ou em send-order-whatsapp (não publicável) -> vazia: true", async () => {
  const arvoreSha = clonarArvore(arvoreBasePadrao());
  arvoreSha["supabase/functions/criar-pagamento/index_test.ts"] =
    'Deno.test("novo caso", () => {});\n';
  arvoreSha["supabase/functions/_shared/a_test.ts"] =
    'Deno.test("outro", () => {});\n';
  arvoreSha["supabase/functions/send-order-whatsapp/index.ts"] =
    'import "../_shared/so-whatsapp.ts";\nexport const wa = 99;\n';
  arvoreSha["supabase/functions/_shared/so-whatsapp.ts"] =
    "export const w = 99;\n";
  arvoreSha["supabase/config.toml"] = arvoreSha["supabase/config.toml"].replace(
    '[functions."send-order-whatsapp"]\nverify_jwt = true',
    '[functions."send-order-whatsapp"]\nverify_jwt = false',
  );

  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha }),
  });
  assertEquals(r, { vazia: true, itens: [] });
});

Deno.test("mudança em supabase/config.toml (verify_jwt) de function publicável -> vazia: false", async () => {
  const arvoreSha = clonarArvore(arvoreBasePadrao());
  arvoreSha["supabase/config.toml"] = arvoreSha["supabase/config.toml"].replace(
    '[functions."webhook-mercadopago"]\nverify_jwt = false',
    '[functions."webhook-mercadopago"]\nverify_jwt = true',
  );
  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha }),
  });
  assertEquals(r.vazia, false);
  assert(
    r.itens.some(
      (i) => i.includes("verify_jwt") && i.includes("webhook-mercadopago"),
    ),
  );

  // Remover seção equivale a voltar para o padrão true
  const arvoreOmitida = clonarArvore(arvoreBasePadrao());
  arvoreOmitida["supabase/config.toml"] = arvoreOmitida[
    "supabase/config.toml"
  ].replace('[functions."webhook-mercadopago"]\nverify_jwt = false\n', "");
  const rOmitida = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvoreOmitida }),
  });
  assertEquals(rOmitida.vazia, false);
  assert(rOmitida.itens.some((i) => i.includes("webhook-mercadopago")));
});

Deno.test("falha fechada: base null/inválida, sha inválido, canais/deps inválidos ou erro de leitura -> vazia: false", async () => {
  for (const baseRuim of [null, undefined, "", "abc", "A".repeat(40), 123]) {
    const r = await exigenciaDaRelease({
      base: baseRuim,
      sha: SHA,
      canais: CANAIS_REAIS,
      deps: criarDeps(),
    });
    assertEquals(r.vazia, false, `base=${String(baseRuim)} deveria bloquear`);
    assert(r.itens.length > 0);
  }

  for (const entradaRuim of [
    null,
    undefined,
    {},
    { base: BASE, sha: "invalido", canais: CANAIS_REAIS, deps: criarDeps() },
    { base: BASE, sha: SHA, canais: null, deps: criarDeps() },
    {
      base: BASE,
      sha: SHA,
      canais: { funcoesNaoPublicadas: "nao-lista" },
      deps: criarDeps(),
    },
    { base: BASE, sha: SHA, canais: CANAIS_REAIS, deps: null },
  ]) {
    const r = await exigenciaDaRelease(entradaRuim);
    assertEquals(r.vazia, false);
    assert(r.itens.length > 0);
  }

  // Erro em listarMigrationsNoSha
  const depsMigErro = criarDeps();
  depsMigErro.listarMigrationsNoSha = () => {
    throw new Error("git falhou");
  };
  const rMigErro = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: depsMigErro,
  });
  assertEquals(rMigErro.vazia, false);
  assertStringIncludes(rMigErro.itens[0], "git falhou");

  // Erro em listarFuncoesNoSha
  const depsFnErro = criarDeps();
  depsFnErro.listarFuncoesNoSha = async () => {
    throw new Error("sem tree");
  };
  const rFnErro = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: depsFnErro,
  });
  assertEquals(rFnErro.vazia, false);
  assertStringIncludes(rFnErro.itens[0], "sem tree");

  // Erro em lerArquivoNoSha (mesmo com base === sha!)
  const depsLerErro = criarDeps();
  depsLerErro.lerArquivoNoSha = () => {
    throw new Error("blob ilegível");
  };
  const rLerErro = await exigenciaDaRelease({
    base: SHA,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: depsLerErro,
  });
  assertEquals(rLerErro.vazia, false);
  assertStringIncludes(rLerErro.itens[0], "blob ilegível");

  // supabase/config.toml ausente (null) na base -> falha fechada
  const arvoreSemToml = clonarArvore(arvoreBasePadrao());
  arvoreSemToml["supabase/config.toml"] = undefined;
  const rSemToml = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreBase: arvoreSemToml }),
  });
  assertEquals(rSemToml.vazia, false);
  assert(rSemToml.itens.some((i) => i.includes("config.toml")));

  // Import relativo quebrado (null) no sha -> falha fechada
  const arvoreImportQuebrado = clonarArvore(arvoreBasePadrao());
  arvoreImportQuebrado["supabase/functions/_shared/sub/c.ts"] = undefined;
  const rQuebrado = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvoreImportQuebrado }),
  });
  assertEquals(rQuebrado.vazia, false);
  assert(rQuebrado.itens.some((i) => i.includes("_shared/sub/c.ts")));
});

// ------------------------------------------------------------------ baseUnicaDaFrota

Deno.test("baseUnicaDaFrota: 1 SHA igual -> retorna SHA; divergência, sem SHA, SHA inválido ou lista vazia -> null", () => {
  assertEquals(
    baseUnicaDaFrota([
      { ref: CAF, shasServidos: [BASE] },
      { ref: SAVY, shasServidos: [BASE] },
      { ref: "cccccccccccccccccccc", shasServidos: [BASE] },
    ]),
    BASE,
  );
  assertEquals(baseUnicaDaFrota([{ ref: CAF, shasServidos: [SHA] }]), SHA);

  // 2 SHAs diferentes entre lojas
  assertEquals(
    baseUnicaDaFrota([
      { ref: CAF, shasServidos: [BASE] },
      { ref: SAVY, shasServidos: [OUTRO] },
    ]),
    null,
  );

  // Uma loja servindo 2 SHAs
  assertEquals(
    baseUnicaDaFrota([
      { ref: CAF, shasServidos: [BASE, OUTRO] },
      { ref: SAVY, shasServidos: [BASE] },
    ]),
    null,
  );

  // Loja sem SHA
  assertEquals(
    baseUnicaDaFrota([
      { ref: CAF, shasServidos: [BASE] },
      { ref: SAVY, shasServidos: [] },
    ]),
    null,
  );
  assertEquals(baseUnicaDaFrota([{ ref: CAF }]), null);

  // SHA inválido
  assertEquals(baseUnicaDaFrota([{ ref: CAF, shasServidos: ["abc"] }]), null);
  assertEquals(
    baseUnicaDaFrota([{ ref: CAF, shasServidos: ["A".repeat(40)] }]),
    null,
  );
  assertEquals(baseUnicaDaFrota([{ ref: CAF, shasServidos: [null] }]), null);

  // Lista vazia ou inválida
  assertEquals(baseUnicaDaFrota([]), null);
  assertEquals(baseUnicaDaFrota(null), null);
  assertEquals(baseUnicaDaFrota(undefined), null);
});

// ------------------------------------------------------------------ helpers puros e paridade com publicar-release.mjs

Deno.test("classificarExigencia falha fechada em entradas tortas e concorda com helpers do portão", () => {
  assertEquals(classificarExigencia(null).vazia, false);
  assertEquals(
    classificarExigencia({
      base: null,
      sha: SHA,
      migrationsDaVersao: [],
      migrationsDaBase: [],
      funcoesDaVersao: new Map(),
      funcoesDaBase: new Map(),
      verifyJwtDaVersao: {},
      verifyJwtDaBase: {},
    }).vazia,
    false,
  );
  assertEquals(
    classificarExigencia({
      base: BASE,
      sha: SHA,
      migrationsDaVersao: "nao-array",
      migrationsDaBase: [],
      funcoesDaVersao: new Map(),
      funcoesDaBase: new Map(),
      verifyJwtDaVersao: {},
      verifyJwtDaBase: {},
    }).vazia,
    false,
  );

  const toml =
    '[functions."criar-pagamento"]\nverify_jwt = true\n[functions.webhook-mercadopago]\nverify_jwt = false\n';
  assertEquals(verifyJwtDoConfig(toml), verifyJwtDoConfigPortao(toml));

  const listaMig = [
    "20261190000000_a.sql",
    "20261201000000_fora.sql",
    "rollback-manual-20261190000000_a.sql",
  ];
  const pol = { migrationsForaDaRelease: [{ versao: "20261201000000" }] };
  assertEquals(
    migrationsDaRelease(listaMig, pol),
    migrationsDaReleasePortao(listaMig, pol),
  );

  const arv = arvoreBasePadrao();
  assertEquals(
    arquivosEsperados("criar-pagamento", (c) => arv[c] ?? null),
    arquivosEsperadosPortao("criar-pagamento", (c) => arv[c] ?? null),
  );
  assertEquals(importsRelativos('import "./a.ts"; import "https://x/y.ts";'), [
    "./a.ts",
  ]);
});
