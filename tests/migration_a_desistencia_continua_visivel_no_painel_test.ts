// A DESISTENCIA CONTINUA VISIVEL NO PAINEL (20261714000000): prova offline do par
// migration + rollback, das fichas 266a/266b e dos registros de publicacao.
// O comportamento no banco real (papeis, teto, ordem, rollback) e' provado em
// tests/banco/desistencia-visivel-no-painel-viva.cjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const VERSAO = "20261714000000";
const NOME = `${VERSAO}_a_desistencia_continua_visivel_no_painel.sql`;
const ROLLBACK = `rollback-manual-${NOME}`;
const A266 = "266a-conferir-a-desistencia-continua-visivel-aplicado";
const B266 = "266b-antes-a-desistencia-continua-visivel-ausente";
const PORTAS = [
  "admin_desistencias_conferidas",
  "admin_desistencias_dos_pedidos",
];
const ASSINATURAS = [
  "public.admin_desistencias_conferidas(boolean, integer)",
  "public.admin_desistencias_dos_pedidos(uuid[])",
];

const lerBruto = (rel: string) => {
  try {
    return Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url));
  } catch (erro) {
    if (erro instanceof Deno.errors.NotFound) return "";
    throw erro;
  }
};
const ler = (rel: string) => lerBruto(rel).replace(/\r/g, "");
const md5 = (s: string) => createHash("md5").update(s, "utf8").digest("hex");

const migration = ler(`supabase/migrations/${NOME}`);
const rollback = ler(`supabase/migrations/${ROLLBACK}`);

function definicao(porta: string): string {
  const ini = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${porta}(`);
  assert.ok(ini >= 0, `definicao de ${porta} ausente`);
  const marca = /AS (\$[a-z_]+\$)/.exec(migration.slice(ini));
  assert.ok(marca, porta);
  const abre = ini + marca.index + marca[0].length;
  return migration.slice(ini, migration.indexOf(`${marca[1]};`, abre));
}
const corpo = (porta: string) =>
  definicao(porta).replace(/^[\s\S]*?AS \$[a-z_]+\$/, "");

Deno.test("1714: par em LF, sem BEGIN/COMMIT, com timeouts e NOTIFY", () => {
  for (const [rotulo, rel] of [
    ["migration", `supabase/migrations/${NOME}`],
    ["rollback", `supabase/migrations/${ROLLBACK}`],
  ]) {
    const bruto = lerBruto(rel);
    assert.ok(bruto.length > 0, `${rotulo} ausente`);
    assert.ok(!bruto.includes("\r"), `${rotulo} deve usar LF puro`);
    assert.deepEqual(
      detectarTransacaoExplicita(removerRuido(bruto)).achados,
      [],
      rotulo,
    );
    assert.ok(/^SET LOCAL lock_timeout = '5s';$/m.test(bruto), rotulo);
    assert.ok(/^SET LOCAL statement_timeout = '30s';$/m.test(bruto), rotulo);
    assert.ok(
      bruto.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"),
      rotulo,
    );
  }
  assert.equal(
    avaliarFase0({
      sqlMigration: migration,
      sqlRollback: rollback,
      temRollback: true,
    }).recusado,
    false,
  );
});

Deno.test("1714: as duas portas sao so leitura, do admin atual, sem anon nem service_role", () => {
  for (const [i, porta] of PORTAS.entries()) {
    const def = definicao(porta);
    assert.match(def, /\nSTABLE\nSECURITY DEFINER\nSET search_path = public\n/);
    assert.match(
      def,
      /IF public\.is_admin_atual\(\) IS DISTINCT FROM true THEN\s+RAISE EXCEPTION 'Acesso restrito ao lojista' USING ERRCODE = '42501';/,
      porta,
    );
    assert.doesNotMatch(
      corpo(porta),
      /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/,
      porta,
    );
    const assinatura = ASSINATURAS.at(i) as string;
    assert.ok(
      migration.includes(
        `REVOKE ALL ON FUNCTION ${assinatura} FROM PUBLIC, anon, authenticated, service_role;`,
      ),
      porta,
    );
    assert.ok(
      migration.includes(
        `GRANT EXECUTE ON FUNCTION ${assinatura} TO authenticated;`,
      ),
      porta,
    );
  }
  assert.equal((migration.match(/^GRANT /gm) ?? []).length, 2);
});

Deno.test("1714: aditiva — nao cria, muda nem apaga tabela, indice ou dado", () => {
  assert.doesNotMatch(
    removerRuido(migration),
    /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE TABLE|CREATE INDEX)\b/i,
  );
  assert.doesNotMatch(
    removerRuido(rollback),
    /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP TABLE|ALTER)\b/i,
  );
  for (const assinatura of ASSINATURAS) {
    assert.ok(
      rollback.includes(`DROP FUNCTION IF EXISTS ${assinatura};`),
      assinatura,
    );
  }
});

Deno.test("1714: pre-voo, rollback e fichas citam o corpo real (md5)", () => {
  const a = ler(`scripts/publicacao/consultas/${A266}.sql`);
  const b = ler(`scripts/publicacao/consultas/${B266}.sql`);
  for (const porta of PORTAS) {
    const hash = md5(corpo(porta));
    for (const [rotulo, texto] of [
      ["migration", migration],
      ["rollback", rollback],
      ["266a", a],
      ["266b", b],
    ]) {
      assert.ok(texto.includes(`'${hash}'`), `${rotulo}: ${porta} ${hash}`);
    }
  }
});

Deno.test("1714: VERIFICACOES do db-apply passa no corpo e pega a retirada do portao", () => {
  const { VERIFICACOES, avaliarChecagem } = require("../scripts/db-apply.cjs");
  const checagens = new Map(Object.entries(VERIFICACOES)).get(NOME) as Array<{
    funcao: string;
    esperado: Array<{ texto: string }>;
  }>;
  assert.deepEqual(
    checagens?.map((c) => c.funcao),
    PORTAS,
  );
  for (const checagem of checagens) {
    const def = `${definicao(checagem.funcao)}`;
    assert.equal(avaliarChecagem(def, checagem).situacao, "verificada");
    for (const m of checagem.esperado) {
      assert.equal(
        avaliarChecagem(def.replace(m.texto, "XX"), checagem).situacao,
        "falhou",
        m.texto,
      );
    }
  }
});

Deno.test("1714: registrada na publicacao, no CI e nas provas do banco", async () => {
  const CONF = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const rolPorConsulta = new Map(Object.entries(CONF.ROL_FECHADO_POR_CONSULTA));
  for (const nome of [A266, B266]) {
    const sql = ler(`scripts/publicacao/consultas/${nome}.sql`);
    assert.equal(CONF.contarStatements(sql), 1, nome);
    assert.equal(rolPorConsulta.get(nome), CONF.ROL_DA_266, nome);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(nome), nome);
    for (const item of CONF.ROL_DA_266) {
      assert.ok(sql.includes(`'${item}'`), `${nome}: falta "${item}"`);
    }
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${nome}\n`,
      ),
      nome,
    );
    assert.equal(
      ler(".github/workflows/rpc-ci.yml").split(
        `"scripts/publicacao/consultas/${nome}.sql"`,
      ).length - 1,
      2,
      `${nome}: os dois gatilhos de caminho do rpc-ci`,
    );
  }
  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((p: { versoes?: string[] }) =>
    (p.versoes ?? []).includes(VERSAO),
  );
  assert.equal(lotes.length, 1);
  assert.equal(lotes[0].consulta, A266);
  assert.equal(lotes[0].ausenciaConfirmadaPor, B266);

  assert.ok(
    ler(".github/workflows/rpc-ci.yml").includes(
      "rodar-isolado.cjs tests/banco/desistencia-visivel-no-painel-viva.cjs",
    ),
  );
  const { funcoes } = JSON.parse(
    ler("tests/banco/portas-do-visitante-permitidas.json"),
  );
  for (const porta of PORTAS) {
    const achada = funcoes.find((p: { funcao: string }) =>
      p.funcao.startsWith(`public.${porta}(`),
    );
    assert.deepEqual(achada?.executa, ["authenticated"], porta);
  }
  // As duas chamam is_admin_atual(): o rollback da 97 recusa enquanto existirem.
  for (const rel of [
    "tests/banco/admin-atual-viva.cjs",
    "tests/banco/pagamentos-rpc-viva.cjs",
  ]) {
    // Depois dela entra só a 20261718000000 (DESFAZER_O_REGISTRO), na ordem da aplicação.
    const lista = ler(rel).split("const POSTERIORES_A_97 = [")[1] ?? "";
    const itens = lista
      .split("\n];")[0]
      .split("\n")
      .map((linha: string) => linha.trim())
      .filter((linha: string) => linha && !linha.startsWith("//"));
    assert.deepEqual(
      itens.slice(-2),
      ["DESISTENCIA_VISIVEL,", "DESFAZER_O_REGISTRO,"],
      rel,
    );
  }
});
