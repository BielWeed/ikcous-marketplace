// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/exigencia-da-release.mjs — cálculo puro de exigência de backend da release (C7 B1/B2).
 *
 * O QUE ESTES TESTES MEDEM (todas as dependências são dublês; nenhuma rede, CLI nem git real):
 *  - release só de front/docs/testes (migrations, config.toml e código/imports transitivos iguais): vazia === true;
 *  - mudança em supabase/migrations/ (nova, removida, renomeada, duplicada ou conteúdo alterado): vazia === false;
 *  - mudança em rollback-manual-*.sql, _arquivadas/ ou migrationsForaDaRelease (igual em base e sha): vazia === true;
 *  - migration saindo de politica.migrationsForaDaRelease ou function saindo de canais.funcoesNaoPublicadas entre base e sha: vazia === false;
 *  - mudança direta em edge function publicável (index.ts, helper relativo, import adicionado/removido ou nova/removida function): vazia === false;
 *  - mudança transitiva em supabase/functions/_shared/ importado por function publicável: vazia === false;
 *  - mudança apenas em *_test.ts dentro de supabase/functions/ ou em send-order-whatsapp
 *    (não publicável segundo o contrato real de canais-de-backend.json): vazia === true;
 *  - mudança em supabase/config.toml (verify_jwt) de function publicável: vazia === false;
 *  - falha fechada (nunca lança, sempre vazia === false) quando base/sha/canais/politica/deps são inválidos
 *    (inclusive Map/Date no lugar de objeto simples, valor não-string em Map de pacote, nome de function inválido),
 *    deps falha ou arquivo obrigatório (config.toml, politica.json, canais-de-backend.json, migration) falta;
 *  - cache de lerArquivoNoSha por execução de exigenciaDaRelease;
 *  - baseUnicaDaFrota(lojas): retorna o SHA quando todas as lojas ativas servem o mesmo SHA;
 *    retorna null em divergência, loja com 2 SHAs, loja sem SHA, SHA inválido ou lista vazia.
 */
import {
  assert,
  assertEquals,
  assertStrictEquals,
  assertStringIncludes,
  assertThrows,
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
  importsRelativos as importsRelativosPortao,
  migrationsDaRelease as migrationsDaReleasePortao,
  verifyJwtDoConfig as verifyJwtDoConfigPortao,
} from "../scripts/frota/publicar-release.mjs";

const BASE = "07a12ddd33aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA = "a1580759629ae0568f76923a0daff6287a21f780";
const OUTRO = "b".repeat(40);
const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";

const CANAIS_REAIS_TEXTO = Deno.readTextFileSync(
  new URL("../scripts/frota/canais-de-backend.json", import.meta.url),
);
const CANAIS_REAIS = JSON.parse(CANAIS_REAIS_TEXTO);
const POLITICA_REAL_TEXTO = Deno.readTextFileSync(
  new URL("../scripts/frota/politica.json", import.meta.url),
);
const POLITICA_REAL = JSON.parse(POLITICA_REAL_TEXTO);

function arvoreBasePadrao() {
  return {
    "scripts/frota/politica.json": JSON.stringify({
      migrationsForaDaRelease: [],
    }),
    "scripts/frota/canais-de-backend.json": CANAIS_REAIS_TEXTO,
    "supabase/migrations/20261190000000_init.sql":
      "CREATE TABLE t1 (id int);\n",
    "supabase/migrations/20261192000000_cupons.sql":
      "CREATE TABLE t2 (id int);\n",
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
  arvoreIgual = undefined,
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
    ...(arvoreIgual !== undefined ? { arvoreIgual } : {}),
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

Deno.test("mudança em supabase/migrations/ (nova, removida, conteúdo editado, duplicada, renomeada) -> vazia: false", async () => {
  const arvoreComNova = clonarArvore(arvoreBasePadrao());
  arvoreComNova["supabase/migrations/20261701000000_nova.sql"] =
    "CREATE TABLE t3 (id int);\n";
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
      arvoreSha: arvoreComNova,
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

  // Conteúdo editado em migration existente (sem arvoreIgual) -> vazia: false
  const arvoreEditada = clonarArvore(arvoreBasePadrao());
  arvoreEditada["supabase/migrations/20261192000000_cupons.sql"] =
    "CREATE TABLE t2 (id bigint);\n";
  const comEditada = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvoreEditada }),
  });
  assertEquals(comEditada.vazia, false);
  assert(comEditada.itens.some((i) => i.includes("20261192000000_cupons.sql")));

  // Conteúdo editado detectado via arvoreIgual -> vazia: false
  const comArvoreIgualFalse = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      arvoreIgual: async () => false,
    }),
  });
  assertEquals(comArvoreIgualFalse.vazia, false);
  assert(comArvoreIgualFalse.itens.length > 0);

  // Versão duplicada (dois arquivos com o mesmo prefixo numérico) -> vazia: false
  const comDuplicada = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261192000000_cupons_v2.sql",
      ],
    }),
  });
  assertEquals(comDuplicada.vazia, false);
  assert(comDuplicada.itens.some((i) => i.includes("20261192000000")));

  // Renomeação mantendo o mesmo prefixo numérico -> vazia: false
  const arvoreRenomeada = clonarArvore(arvoreBasePadrao());
  arvoreRenomeada["supabase/migrations/20261192000000_cupons_renomeada.sql"] =
    arvoreRenomeada["supabase/migrations/20261192000000_cupons.sql"];
  const comRenomeada = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons_renomeada.sql",
      ],
      arvoreSha: arvoreRenomeada,
    }),
  });
  assertEquals(comRenomeada.vazia, false);
  assert(comRenomeada.itens.some((i) => i.includes("20261192000000")));
});

Deno.test("rollback-manual, _arquivadas e migrationsForaDaRelease editados sem mexer em exigida -> vazia: true", async () => {
  const arvoreBase = clonarArvore(arvoreBasePadrao());
  const arvoreSha = clonarArvore(arvoreBasePadrao());
  arvoreBase["scripts/frota/politica.json"] = POLITICA_REAL_TEXTO;
  arvoreSha["scripts/frota/politica.json"] = POLITICA_REAL_TEXTO;
  arvoreBase["supabase/migrations/rollback-manual-20261192000000_cupons.sql"] =
    "DROP TABLE t2;\n";
  arvoreSha["supabase/migrations/rollback-manual-20261192000000_cupons.sql"] =
    "DROP TABLE IF EXISTS t2;\n";
  arvoreBase["supabase/migrations/20261201000000_fora.sql"] = "-- antigo\n";
  arvoreSha["supabase/migrations/20261201000000_fora.sql"] = "-- novo\n";

  const chamadasArvoreIgual = [];
  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    politica: POLITICA_REAL,
    deps: criarDeps({
      migrationsBase: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_fora.sql",
        "rollback-manual-20261192000000_cupons.sql",
        "_arquivadas",
      ],
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_fora.sql",
        "rollback-manual-20261192000000_cupons.sql",
        "_arquivadas",
      ],
      arvoreBase,
      arvoreSha,
      arvoreIgual: async (_b, _s, caminhos) => {
        chamadasArvoreIgual.push(caminhos);
        // A pasta inteira difere (rollback/fora), mas os caminhos exatos exigidos são iguais
        if (caminhos.length === 1 && caminhos[0] === "supabase/migrations")
          return false;
        return true;
      },
    }),
  });
  assertEquals(r, { vazia: true, itens: [] });
  assertEquals(chamadasArvoreIgual, [
    ["supabase/migrations"],
    [
      "supabase/migrations/20261190000000_init.sql",
      "supabase/migrations/20261192000000_cupons.sql",
    ],
  ]);

  // Sem arvoreIgual também não dá falso positivo para rollback-manual/_arquivadas/migrationsForaDaRelease
  const rSemArvore = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    politica: POLITICA_REAL,
    deps: criarDeps({
      migrationsBase: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_fora.sql",
        "rollback-manual-20261192000000_cupons.sql",
        "_arquivadas",
      ],
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_fora.sql",
        "rollback-manual-20261192000000_cupons.sql",
        "_arquivadas",
      ],
      arvoreBase,
      arvoreSha,
    }),
  });
  assertEquals(rSemArvore, { vazia: true, itens: [] });
});

Deno.test("migration saindo de migrationsForaDaRelease ou function saindo de funcoesNaoPublicadas entre base e sha -> vazia: false", async () => {
  // Migration estava em migrationsForaDaRelease na base e passou a ser exigida no sha
  const arvoreBaseMigFora = clonarArvore(arvoreBasePadrao());
  arvoreBaseMigFora["scripts/frota/politica.json"] = JSON.stringify({
    migrationsForaDaRelease: [{ versao: "20261201000000" }],
  });
  arvoreBaseMigFora["supabase/migrations/20261201000000_promovida.sql"] =
    "-- sql\n";
  const arvoreShaMigPromovida = clonarArvore(arvoreBasePadrao());
  arvoreShaMigPromovida["scripts/frota/politica.json"] = JSON.stringify({
    migrationsForaDaRelease: [],
  });
  arvoreShaMigPromovida["supabase/migrations/20261201000000_promovida.sql"] =
    "-- sql\n";

  const rMig = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsBase: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_promovida.sql",
      ],
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_promovida.sql",
      ],
      arvoreBase: arvoreBaseMigFora,
      arvoreSha: arvoreShaMigPromovida,
    }),
  });
  assertEquals(rMig.vazia, false);
  assert(rMig.itens.some((i) => i.includes("20261201000000")));

  // Function estava em funcoesNaoPublicadas na base e virou publicável no sha
  const canaisBase = {
    ...CANAIS_REAIS,
    funcoesNaoPublicadas: ["send-order-whatsapp", "webhook-mercadopago"],
  };
  const arvoreBaseFnFora = clonarArvore(arvoreBasePadrao());
  arvoreBaseFnFora["scripts/frota/canais-de-backend.json"] =
    JSON.stringify(canaisBase);

  const rFn = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      arvoreBase: arvoreBaseFnFora,
    }),
  });
  assertEquals(rFn.vazia, false);
  assert(rFn.itens.some((i) => i.includes("webhook-mercadopago")));

  // politicaDaBase e canaisDaBase opcionais também funcionam
  const rComParam = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    politica: { migrationsForaDaRelease: [] },
    politicaDaBase: { migrationsForaDaRelease: [{ versao: "20261201000000" }] },
    canaisDaBase: canaisBase,
    deps: criarDeps({
      migrationsBase: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_promovida.sql",
      ],
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261201000000_promovida.sql",
      ],
      arvoreBase: arvoreBaseMigFora,
      arvoreSha: arvoreShaMigPromovida,
    }),
  });
  assertEquals(rComParam.vazia, false);
  assert(rComParam.itens.some((i) => i.includes("20261201000000")));
  assert(rComParam.itens.some((i) => i.includes("webhook-mercadopago")));
});

Deno.test("mudança direta em edge function publicável (index.ts, helper, import adicionado/removido, nova ou removida) -> vazia: false", async () => {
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

  // Import relativo/_shared adicionado no sha
  const arvImportAdd = clonarArvore(arvoreBasePadrao());
  arvImportAdd["supabase/functions/webhook-mercadopago/index.ts"] =
    'import "../_shared/b.ts";\nexport const wh = 1;\n';
  const rImportAdd = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvImportAdd }),
  });
  assertEquals(rImportAdd.vazia, false);
  assert(rImportAdd.itens.some((i) => i.includes("webhook-mercadopago")));

  // Import relativo/_shared removido no sha
  const arvImportRem = clonarArvore(arvoreBasePadrao());
  arvImportRem["supabase/functions/criar-pagamento/helper.ts"] =
    "export const helper = () => 1;\n";
  const rImportRem = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvImportRem }),
  });
  assertEquals(rImportRem.vazia, false);
  assert(rImportRem.itens.some((i) => i.includes("_shared/b.ts")));

  // Function nova adicionada no sha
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

  // Function publicável removida no sha
  const rRemovida = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      funcoesSha: ["_shared", "criar-pagamento", "send-order-whatsapp"],
    }),
  });
  assertEquals(rRemovida.vazia, false);
  assert(rRemovida.itens.some((i) => i.includes("webhook-mercadopago")));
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

Deno.test("cache local em exigenciaDaRelease lê cada arquivo do SHA uma única vez", async () => {
  const leituras = new Map();
  // criar-pagamento importa _shared/a.ts e helper.ts; webhook-mercadopago também importa _shared/a.ts
  const arvore = arvoreBasePadrao();
  arvore["supabase/functions/webhook-mercadopago/index.ts"] =
    'import "../_shared/a.ts";\nexport const wh = 1;\n';
  const depsShared = {
    ...criarDeps({ arvoreBase: arvore, arvoreSha: arvore }),
    lerArquivoNoSha: (s, caminho) => {
      const k = `${s}:${caminho}`;
      leituras.set(k, (leituras.get(k) ?? 0) + 1);
      return arvore[caminho] ?? null;
    },
  };
  const r = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: depsShared,
  });
  assertEquals(r, { vazia: true, itens: [] });
  assertEquals(leituras.get(`${SHA}:supabase/functions/_shared/a.ts`), 1);
  assertEquals(leituras.get(`${SHA}:supabase/functions/_shared/sub/c.ts`), 1);
  assertEquals(leituras.get(`${BASE}:supabase/config.toml`), 1);
  assertEquals(leituras.get(`${SHA}:supabase/config.toml`), 1);
});

Deno.test("falha fechada: entradas tortas (Map, Date, política/canais inválidos), config.toml ausente, migration ilegível ou erro de leitura -> vazia: false", async () => {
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
    { base: BASE, sha: SHA, canais: new Map(), deps: criarDeps() },
    {
      base: BASE,
      sha: SHA,
      canais: { funcoesNaoPublicadas: "nao-lista" },
      deps: criarDeps(),
    },
    {
      base: BASE,
      sha: SHA,
      canais: CANAIS_REAIS,
      politica: new Map(),
      deps: criarDeps(),
    },
    {
      base: BASE,
      sha: SHA,
      canais: CANAIS_REAIS,
      politica: "invalida",
      deps: criarDeps(),
    },
    {
      base: BASE,
      sha: SHA,
      canais: CANAIS_REAIS,
      politicaDaBase: new Date(),
      deps: criarDeps(),
    },
    {
      base: BASE,
      sha: SHA,
      canais: CANAIS_REAIS,
      canaisDaBase: new Map(),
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

  // supabase/config.toml ausente na base ou no sha -> falha fechada
  const arvoreSemToml = clonarArvore(arvoreBasePadrao());
  arvoreSemToml["supabase/config.toml"] = undefined;
  const rSemTomlBase = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreBase: arvoreSemToml }),
  });
  assertEquals(rSemTomlBase.vazia, false);
  assert(rSemTomlBase.itens.some((i) => i.includes("config.toml")));

  const rSemTomlSha = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvoreSemToml }),
  });
  assertEquals(rSemTomlSha.vazia, false);
  assert(rSemTomlSha.itens.some((i) => i.includes("config.toml")));

  // politica.json ou canais-de-backend.json ausentes ou inválidos na base -> falha fechada
  const arvoreSemPoliticaBase = clonarArvore(arvoreBasePadrao());
  arvoreSemPoliticaBase["scripts/frota/politica.json"] = "{json quebrado";
  const rPolBaseRuim = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreBase: arvoreSemPoliticaBase }),
  });
  assertEquals(rPolBaseRuim.vazia, false);

  const arvoreSemCanaisBase = clonarArvore(arvoreBasePadrao());
  arvoreSemCanaisBase["scripts/frota/canais-de-backend.json"] = undefined;
  const rCanaisBaseRuim = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreBase: arvoreSemCanaisBase }),
  });
  assertEquals(rCanaisBaseRuim.vazia, false);

  // Migration exigida sem conteúdo legível (sem arvoreIgual) -> falha fechada
  const arvoreSemSql = clonarArvore(arvoreBasePadrao());
  arvoreSemSql["supabase/migrations/20261192000000_cupons.sql"] = undefined;
  const rSqlAusente = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({ arvoreSha: arvoreSemSql }),
  });
  assertEquals(rSqlAusente.vazia, false);
  assert(
    rSqlAusente.itens.some((i) => i.includes("20261192000000_cupons.sql")),
  );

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

  // SHA inválido e elemento não-objeto-simples
  assertEquals(baseUnicaDaFrota([{ ref: CAF, shasServidos: ["abc"] }]), null);
  assertEquals(
    baseUnicaDaFrota([{ ref: CAF, shasServidos: ["A".repeat(40)] }]),
    null,
  );
  assertEquals(baseUnicaDaFrota([{ ref: CAF, shasServidos: [null] }]), null);
  assertEquals(baseUnicaDaFrota([new Map()]), null);

  // Lista vazia ou inválida
  assertEquals(baseUnicaDaFrota([]), null);
  assertEquals(baseUnicaDaFrota(null), null);
  assertEquals(baseUnicaDaFrota(undefined), null);
});

// ------------------------------------------------------------------ helpers puros, entradas tortas e paridade com publicar-release.mjs

Deno.test("classificarExigencia falha fechada em entradas tortas (Map, pacote com undefined/123, nome inválido) e concorda com o portão", () => {
  assertEquals(classificarExigencia(null).vazia, false);
  assertEquals(classificarExigencia(new Map()).vazia, false);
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
  // Map no lugar de objeto simples em verifyJwt
  assertEquals(
    classificarExigencia({
      base: BASE,
      sha: SHA,
      migrationsDaVersao: [],
      migrationsDaBase: [],
      funcoesDaVersao: new Map(),
      funcoesDaBase: new Map(),
      verifyJwtDaVersao: new Map(),
      verifyJwtDaBase: {},
    }).vazia,
    false,
  );

  // Valor undefined ou numérico dentro do Map do pacote -> falha fechada!
  for (const valorRuim of [undefined, null, 123, {}]) {
    const pkgRuim = new Map([
      ["supabase/functions/criar-pagamento/index.ts", valorRuim],
    ]);
    const r = classificarExigencia({
      base: BASE,
      sha: SHA,
      migrationsDaVersao: [],
      migrationsDaBase: [],
      funcoesDaVersao: new Map([["criar-pagamento", pkgRuim]]),
      funcoesDaBase: new Map([["criar-pagamento", pkgRuim]]),
      verifyJwtDaVersao: {},
      verifyJwtDaBase: {},
    });
    assertEquals(
      r.vazia,
      false,
      `valor ${String(valorRuim)} no Map do pacote deveria bloquear`,
    );
  }

  // Chave inválida no Map de funções -> falha fechada!
  const pkgValido = new Map([
    ["supabase/functions/criar-pagamento/index.ts", "x"],
  ]);
  assertEquals(
    classificarExigencia({
      base: BASE,
      sha: SHA,
      migrationsDaVersao: [],
      migrationsDaBase: [],
      funcoesDaVersao: new Map([["../invalida", pkgValido]]),
      funcoesDaBase: new Map([["../invalida", pkgValido]]),
      verifyJwtDaVersao: {},
      verifyJwtDaBase: {},
    }).vazia,
    false,
  );

  // migrationsDaRelease(lista, null) lança "politica inválida"
  const listaMig = [
    "20261190000000_a.sql",
    "20261201000000_fora.sql",
    "rollback-manual-20261190000000_a.sql",
  ];
  assertThrows(() => migrationsDaRelease(listaMig, null));
  assertThrows(() => migrationsDaRelease(listaMig, []));

  const toml =
    '[functions."criar-pagamento"]\nverify_jwt = true\n[functions.webhook-mercadopago]\nverify_jwt = false\n';
  assertEquals(verifyJwtDoConfig(toml), verifyJwtDoConfigPortao(toml));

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

Deno.test("ANTES DE CRESCER #1: arvoreIgual fatia caminhosExigidos em lotes de 100 e para no primeiro lote !== true", async () => {
  const gerarMigrations = (n) =>
    Array.from(
      { length: n },
      (_, i) => `${String(20261000000000 + i).padStart(14, "0")}_mig_${i}.sql`,
    );

  // 250 migrations exigidas: pasta retorna false (ex.: rollback-manual alterado),
  // lotes devem sair em 100 + 100 + 50 (nunca > 100 num mesmo processo git no Windows).
  const mig250 = gerarMigrations(250);
  const chamadas250 = [];
  const r250 = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsBase: mig250,
      migrationsSha: mig250,
      arvoreIgual: async (_a, _b, caminhos) => {
        chamadas250.push([...caminhos]);
        if (caminhos.length === 1 && caminhos[0] === "supabase/migrations")
          return false;
        return true;
      },
    }),
  });
  assertEquals(r250, { vazia: true, itens: [] });
  assertEquals(
    chamadas250.map((c) => c.length),
    [1, 100, 100, 50],
  );
  const cobertos = chamadas250.slice(1).flat();
  assertEquals(
    cobertos,
    mig250.map((m) => `supabase/migrations/${m}`),
  );

  // Curto-circuito: lote 1 (2º lote) retorna false -> NÃO chama o lote 2.
  const chamadasCurto = [];
  const rCurto = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsBase: mig250,
      migrationsSha: mig250,
      arvoreIgual: async (_a, _b, caminhos) => {
        chamadasCurto.push([...caminhos]);
        if (chamadasCurto.length === 1) return false; // pasta
        if (chamadasCurto.length === 2) return true; // lote 0 (100)
        return false; // lote 1 (100) -> deve parar aqui
      },
    }),
  });
  assertEquals(rCurto.vazia, false);
  assertEquals(
    chamadasCurto.map((c) => c.length),
    [1, 100, 100],
  );

  // Falha fechada: lote retornando undefined (não === true) para imediatamente.
  const chamadasIndef = [];
  const rIndef = await exigenciaDaRelease({
    base: BASE,
    sha: SHA,
    canais: CANAIS_REAIS,
    deps: criarDeps({
      migrationsBase: gerarMigrations(150),
      migrationsSha: gerarMigrations(150),
      arvoreIgual: async (_a, _b, caminhos) => {
        chamadasIndef.push(caminhos.length);
        if (chamadasIndef.length === 1) return false;
        return undefined;
      },
    }),
  });
  assertEquals(rIndef.vazia, false);
  assertEquals(chamadasIndef, [1, 100]);

  // Fronteira exata: 100 -> 1 lote (100); 101 -> 2 lotes (100, 1).
  for (const [qtd, esperado] of [
    [100, [1, 100]],
    [101, [1, 100, 1]],
  ]) {
    const migN = gerarMigrations(qtd);
    const tamanhos = [];
    const rN = await exigenciaDaRelease({
      base: BASE,
      sha: SHA,
      canais: CANAIS_REAIS,
      deps: criarDeps({
        migrationsBase: migN,
        migrationsSha: migN,
        arvoreIgual: async (_a, _b, caminhos) => {
          tamanhos.push(caminhos.length);
          return tamanhos.length > 1;
        },
      }),
    });
    assertEquals(rN, { vazia: true, itens: [] });
    assertEquals(tamanhos, esperado);
  }
});

Deno.test("ANOTADO #2: publicar-release.mjs reutiliza os 4 helpers compartilhados de exigencia-da-release.mjs sem duplicação", () => {
  assertStrictEquals(migrationsDaReleasePortao, migrationsDaRelease);
  assertStrictEquals(verifyJwtDoConfigPortao, verifyJwtDoConfig);
  assertStrictEquals(importsRelativosPortao, importsRelativos);
  assertStrictEquals(arquivosEsperadosPortao, arquivosEsperados);
});
