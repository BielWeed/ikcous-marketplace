// DESFAZER RECEBIMENTO EM DINHEIRO DE CAIXA FECHADO RECUSA (20261713000000):
// prova offline do par migration + rollback, fichas 265a/265b, registros de publicacao e cadeia de posteriores.
// O comportamento no banco real (incluindo corrida com fin_caixa_fechar_sessao e mutantes) e' provado em
// tests/banco/desfazer-recebimento-de-caixa-fechado-viva.cjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const NOME = "20261713000000_desfazer_recebimento_de_caixa_fechado_recusa.sql";
const ROLLBACK = `rollback-manual-${NOME}`;
const ANTERIOR = "20261243000000_desfazer_recebimento_recusa_com_devolucao.sql";
const HASH_ANTERIOR = "88270bb1e228c90be73acca03a3cee4e";
const A265 = "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado";
const B265 = "265b-antes-desfazer-recebimento-de-caixa-fechado-base-vigente";
const MENSAGEM =
  "Este recebimento em dinheiro já entrou em um caixa fechado e não pode ser desfeito. Para acertar o valor, registre uma devolução ou um lançamento de ajuste no Financeiro.";

const dir = new URL("../supabase/migrations/", import.meta.url);
const lerBruto = (rel: string) =>
  Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url));
const ler = (rel: string) => lerBruto(rel).replace(/\r/g, "");
const md5 = (s: string) => createHash("md5").update(s, "utf8").digest("hex");

function definicao(sql: string): string {
  const ini = sql.indexOf(
    "CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(",
  );
  assert.ok(ini >= 0, "definicao de registrar_pagamento_recebido ausente");
  const fim = sql.indexOf("$$;", sql.indexOf("AS $$", ini)) + "$$;".length;
  return sql.slice(ini, fim);
}

function corpo(def: string): string {
  return def.slice(
    def.indexOf("AS $$") + "AS $$".length,
    def.lastIndexOf("$$;"),
  );
}

const migration = ler(`supabase/migrations/${NOME}`);
const rollback = ler(`supabase/migrations/${ROLLBACK}`);
const fonte = ler(`supabase/migrations/${ANTERIOR}`);
const antesDef = definicao(fonte);
const depoisDef = definicao(migration);
const voltaDef = definicao(rollback);
const HASH_NOVO = md5(corpo(depoisDef));

const MARCA_INI =
  "            -- >>> desfazer recebimento de caixa fechado recusa (20261713000000)\n";
const MARCA_FIM =
  "            -- <<< desfazer recebimento de caixa fechado recusa (20261713000000)\n\n";

Deno.test("1713: LF puro e fase 0 do db-prove-rollback aceitam o par (sem BEGIN/COMMIT)", () => {
  const migBruto = lerBruto(`supabase/migrations/${NOME}`);
  const rbBruto = lerBruto(`supabase/migrations/${ROLLBACK}`);
  assert.ok(!migBruto.includes("\r"), "migration deve usar LF puro");
  assert.ok(!rbBruto.includes("\r"), "rollback deve usar LF puro");
  const r = avaliarFase0({
    sqlMigration: migBruto,
    sqlRollback: rbBruto,
    temRollback: true,
  });
  assert.equal(r.recusado, false, JSON.stringify(r));
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(migBruto)).achados,
    [],
  );
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(rbBruto)).achados,
    [],
  );
});

Deno.test("1713: corpo parte da 20261243000000 (vigente), so o bloco marcado muda e rollback restaura byte a byte", () => {
  const fontes = [...Deno.readDirSync(dir)]
    .map((e) => e.name)
    .filter((n) => /^\d{14}_.*\.sql$/.test(n))
    .sort();
  const quem = fontes.filter((n) =>
    ler(`supabase/migrations/${n}`).includes(
      "CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(",
    ),
  );
  assert.equal(quem.at(-1), NOME);
  assert.equal(quem.at(-2), ANTERIOR);

  assert.equal(md5(corpo(antesDef)), HASH_ANTERIOR);
  assert.equal(md5(corpo(voltaDef)), HASH_ANTERIOR);
  assert.equal(voltaDef, antesDef, "rollback != definicao da 20261243000000");
  assert.equal(
    depoisDef.split("AS $$")[0],
    antesDef.split("AS $$")[0],
    "cabecalho da funcao mudou",
  );
  assert.notEqual(HASH_NOVO, HASH_ANTERIOR);

  const iIni = depoisDef.indexOf(MARCA_INI);
  const iFim = depoisDef.indexOf(MARCA_FIM);
  assert.ok(iIni > 0 && iFim > iIni, "bloco marcado ausente");
  const revertida =
    depoisDef.slice(0, iIni) + depoisDef.slice(iFim + MARCA_FIM.length);
  assert.equal(
    revertida,
    antesDef,
    "fora do bloco marcado, nada pode mudar em relacao a 20261243000000",
  );

  const bloco = depoisDef.slice(iIni, iFim + MARCA_FIM.length);
  assert.ok(
    bloco.includes(
      "IF v_payment_method = 'cash' AND v_recebido_em IS NOT NULL THEN",
    ),
  );
  assert.ok(bloco.includes("f1000000-0000-4000-8000-000000000001'::uuid"));
  assert.ok(bloco.includes("FOR SHARE OF s;"));
  assert.ok(bloco.includes("AND s.status = 'fechado'"));
  assert.ok(bloco.includes("AND v_recebido_em >= s.aberto_em"));
  assert.ok(bloco.includes("AND v_recebido_em <= s.fechado_em"));
  assert.ok(bloco.includes(MENSAGEM));
  assert.ok(bloco.includes("USING ERRCODE = '22023';"));
});

Deno.test("1713: pre-voo, conferencia, timeouts, NOTIFY pgrst, hashes reais e sem DDL/GRANT/DML fora do corpo", () => {
  for (const [rotulo, texto] of [
    ["migration", migration],
    ["rollback", rollback],
  ] as const) {
    assert.ok(/^SET LOCAL lock_timeout = '5s';$/m.test(texto), rotulo);
    assert.ok(/^SET LOCAL statement_timeout = '30s';$/m.test(texto), rotulo);
    assert.ok(
      texto.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"),
      rotulo,
    );
    assert.equal(
      (texto.match(/CREATE OR REPLACE FUNCTION public\./g) ?? []).length,
      1,
      rotulo,
    );
    assert.ok(texto.includes("B1_BASELINE_DIVERGENT"), rotulo);
    assert.ok(texto.includes(HASH_ANTERIOR), `${rotulo}: cita hash anterior`);
    assert.ok(
      texto.includes(HASH_NOVO),
      `${rotulo}: precisa citar o hash MD5 real (${HASH_NOVO}) — rode a substituicao de __MD5_PROSRC_20261713000000__`,
    );
    assert.ok(
      !texto.includes("__MD5_PROSRC_20261713000000__"),
      `${rotulo}: placeholder de MD5 ainda nao foi substituido pelo hash real`,
    );
    const semFuncao = texto
      .replace(definicao(texto), "")
      .replace(/--[^\n]*/g, "");
    assert.doesNotMatch(
      semFuncao,
      /\b(?:GRANT|REVOKE|INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|BEGIN;|COMMIT)\b/i,
      rotulo,
    );
  }
});

Deno.test("1713: db-apply.cjs VERIFICACOES passa no corpo novo, reprova no antigo e cada marcador pega regressao", () => {
  const { VERIFICACOES, avaliarChecagem } = require("../scripts/db-apply.cjs");
  // eslint-disable-next-line security/detect-object-injection -- nome literal desta migration
  const checagens = VERIFICACOES[NOME] as Array<{
    funcao: string;
    esperado: Array<{ texto: string; vezes?: number }>;
  }>;
  assert.ok(Array.isArray(checagens) && checagens.length === 1);
  assert.equal(checagens[0].funcao, "registrar_pagamento_recebido");
  assert.equal(avaliarChecagem(depoisDef, checagens[0]).situacao, "verificada");
  assert.equal(avaliarChecagem(antesDef, checagens[0]).situacao, "falhou");
  for (const m of checagens[0].esperado) {
    assert.equal(
      avaliarChecagem(depoisDef.replace(m.texto, "XX"), checagens[0]).situacao,
      "falhou",
      `marcador nao pegou regressao: ${m.texto.slice(0, 60)}`,
    );
  }
});

Deno.test("1713: consultas 265a/265b, rol fechado, workflow, canais, 46a, 8e e cadeia de posteriores", async () => {
  const CONF = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const cA = ler(`scripts/publicacao/consultas/${A265}.sql`);
  const cB = ler(`scripts/publicacao/consultas/${B265}.sql`);

  const rolPorConsulta = new Map(Object.entries(CONF.ROL_FECHADO_POR_CONSULTA));
  for (const [nome, sql, rol] of [
    [A265, cA, CONF.ROL_DA_265A],
    [B265, cB, CONF.ROL_DA_265B],
  ] as const) {
    assert.equal(CONF.contarStatements(sql), 1, nome);
    assert.equal(rolPorConsulta.get(nome), rol, nome);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(nome), nome);
    assert.equal(rol.length, 6, nome);
    for (const item of rol) {
      assert.ok(sql.includes(`'${item}'`), `${nome}: falta "${item}"`);
    }
    const foraAscii = sql
      .split("\n")
      .slice(1)
      .filter((l) => [...l].some((ch) => ch.charCodeAt(0) > 127));
    assert.deepEqual(
      foraAscii,
      [],
      `${nome}: caractere nao-ASCII fora da linha 1`,
    );
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${nome}\n`,
      ),
      `${nome} ausente em conferir-banco-da-loja.yml`,
    );
  }

  assert.ok(cA.includes(`'${HASH_NOVO}'`), "265a cita md5 novo real");
  assert.ok(!cA.includes(HASH_ANTERIOR), "265a nao cita md5 anterior");
  assert.ok(cB.includes(`'${HASH_ANTERIOR}'`), "265b cita md5 anterior");
  assert.ok(!cB.includes(HASH_NOVO), "265b nao cita md5 novo");

  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((p: { versoes?: string[] }) =>
    (p.versoes ?? []).includes("20261713000000"),
  );
  assert.equal(lotes.length, 1);
  assert.equal(lotes[0].consulta, A265);
  assert.equal(lotes[0].ausenciaConfirmadaPor, B265);

  // Sucessoras registradas em 46a e 8e
  const c46a = ler(
    "scripts/publicacao/consultas/46a-conferir-desfazer-recebimento-aplicado.sql",
  );
  assert.ok(
    c46a.includes(
      `CASE WHEN f.m = '${HASH_NOVO}' THEN '${HASH_ANTERIOR}' ELSE f.m END`,
    ),
    "46a aceita 20261713000000 como sucessora",
  );
  const c8e = ler(
    "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
  );
  assert.ok(
    c8e.includes(
      `('registrar_pagamento_recebido', '${HASH_NOVO}', '20261713000000')`,
    ),
    "8e aceita 20261713000000 como sucessora",
  );

  // Cadeia de posteriores nas provas existentes
  for (const rel of [
    "tests/banco/desfazer-recebimento-posterior.cjs",
    "tests/banco/desfazer-recebimento-viva.cjs",
    "tests/banco/desfazer-recebimento-portao-viva.cjs",
    "tests/banco/admin-atual-viva.cjs",
    "tests/banco/pagamentos-rpc-viva.cjs",
  ]) {
    assert.ok(
      ler(rel).includes("desfazer-recebimento-de-caixa-fechado-posterior.cjs"),
      `${rel} nao desfaz a 20261713000000 antes`,
    );
  }
});
