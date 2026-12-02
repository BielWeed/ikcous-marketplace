// O NOME COMPLETO SO O PAINEL LE — prova offline do par 20261702000000 + rollback (a "etapa 2" anunciada pela
// 20261408000000). O COMPORTAMENTO (cliente logada e visitante sem full_name; nome publico, embed, vitrine, painel e a
// propria conta iguais; controle sem a migration; rollback byte a byte; pre-voo; fichas sabotadas) e' provado em
// tests/banco/o-nome-completo-so-o-painel-le-viva.cjs. Aqui fica o que se prova so lendo o texto.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const versao = "20261702000000";
const nome = `${versao}_o_nome_completo_so_o_painel_le.sql`;
const antes = "253b-antes-o-nome-completo-so-o-painel-le-base-vigente";
const depois = "253a-conferir-o-nome-completo-so-o-painel-le-aplicado";
const PROVA_VIVA = "tests/banco/o-nome-completo-so-o-painel-le-viva.cjs";

const lerBruto = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url));
const ler = (caminho: string) => lerBruto(caminho).replace(/\r\n/g, "\n");
/** O SQL de topo: sem comentario de linha, sem o corpo dos blocos DO, espacos normalizados. */
const topo = (sql: string) =>
  sql
    .replace(/^\s*--[^\n]*/gm, "")
    .replace(/DO \$(\w+)\$[\s\S]*?END \$\1\$;/g, "DO;")
    .replace(/\s+/g, " ")
    .trim();
const migration = () => ler(`supabase/migrations/${nome}`);
const rollback = () => ler(`supabase/migrations/rollback-manual-${nome}`);

Deno.test("1702: avaliarFase0 aceita o par; sem BEGIN/COMMIT; LF; lock_timeout antes do pre-voo", () => {
  const res = avaliarFase0({
    sqlMigration: migration(),
    sqlRollback: rollback(),
    temRollback: true,
  });
  assert.equal(
    res.recusado,
    false,
    `motivos: ${(res.motivos || []).join("; ")}`,
  );
  for (const sql of [migration(), rollback()]) {
    assert.deepEqual(detectarTransacaoExplicita(removerRuido(sql)).achados, []);
    const iLock = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    assert.ok(iLock >= 0 && iLock < sql.indexOf("DO $preflight"));
  }
  for (const n of [nome, `rollback-manual-${nome}`])
    assert.ok(!lerBruto(`supabase/migrations/${n}`).includes("\r"), n);
});

Deno.test("1702: a migration so tira o SELECT de full_name de anon e authenticated, nada de dado", () => {
  assert.equal(
    topo(migration()),
    "SET LOCAL lock_timeout = '5s'; DO; " +
      "REVOKE SELECT ON TABLE public.public_profiles FROM anon, authenticated; " +
      "GRANT SELECT (id, avatar_url, created_at, cover_url, nome_publico) ON TABLE public.public_profiles TO anon, authenticated; " +
      "DO; NOTIFY pgrst, 'reload schema';",
  );
  // Nenhuma escrita de dado nem DDL de objeto, nem dentro dos blocos DO.
  assert.doesNotMatch(
    removerRuido(migration()),
    /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE)\b/i,
  );
});

Deno.test("1702: a lista do GRANT e' TODAS as colunas de public_profiles menos full_name", () => {
  const baseline = ler(
    "supabase/migrations/20260806000000_baseline_do_schema_vivo.sql",
  );
  const tabela = baseline.match(
    /CREATE TABLE public\.public_profiles \(([\s\S]*?)\n\);/,
  )?.[1];
  assert.ok(tabela, "baseline sem public_profiles");
  const colunas = tabela
    .split("\n")
    .map((l) => l.trim().match(/^([a-z_]+)\s/)?.[1])
    .filter(Boolean) as string[];
  // A unica coluna que nasceu depois do baseline: nome_publico (20261408000000).
  assert.match(
    ler(
      "supabase/migrations/20261408000000_o_nome_de_quem_avalia_aparece_abreviado.sql",
    ),
    /ALTER TABLE public\.public_profiles\s+ADD COLUMN nome_publico /,
  );
  const todas = [...colunas, "nome_publico"].sort();
  const lista = migration()
    .match(/GRANT SELECT \(([^)]*)\)\s+ON TABLE public\.public_profiles/)?.[1]
    ?.split(",")
    .map((c) => c.trim());
  assert.ok(lista);
  assert.deepEqual([...lista, "full_name"].sort(), todas);
  // O pre-voo recusa uma coluna que ele nao conhece (a lista acima ficaria velha em silencio).
  assert.ok(
    migration().includes(
      "ARRAY['avatar_url', 'cover_url', 'created_at', 'full_name', 'id', 'nome_publico']",
    ),
  );
});

Deno.test("1702: o estado de antes e' o padrao da plataforma — nenhuma migration anterior mexeu nos grants de public_profiles", () => {
  const outras: string[] = [];
  for (const e of Deno.readDirSync(
    new URL("../supabase/migrations/", import.meta.url),
  )) {
    if (!e.isFile || !/^\d{14}_.+\.sql$/.test(e.name) || e.name === nome)
      continue;
    // Instrucao por instrucao (o `;` separa): GRANT/REVOKE que cita public_profiles como objeto.
    const instrucoes = removerRuido(ler(`supabase/migrations/${e.name}`))
      .split(";")
      .map((i) => i.replace(/\s+/g, " ").trim());
    if (
      instrucoes.some(
        (i) =>
          /^(?:GRANT|REVOKE) /i.test(i) &&
          / ON (?:TABLE )?(?:public\.)?"?public_profiles"?(?:[ ,]|$)/i.test(i),
      )
    )
      outras.push(e.name);
  }
  assert.deepEqual(outras, []);
});

Deno.test("1702: o rollback devolve o SELECT da tabela inteira e nada mais", () => {
  assert.equal(
    topo(rollback()),
    "SET LOCAL lock_timeout = '5s'; DO; " +
      "REVOKE SELECT ON TABLE public.public_profiles FROM anon, authenticated; " +
      "GRANT SELECT ON TABLE public.public_profiles TO anon, authenticated; " +
      "DO; NOTIFY pgrst, 'reload schema';",
  );
  assert.doesNotMatch(
    removerRuido(rollback()),
    /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE)\b/i,
  );
});

Deno.test("1702: fichas de catalogo e prova viva ligadas aos portoes", async () => {
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const workflow = ler(".github/workflows/rpc-ci.yml");
  const itensDe = (ficha: string) =>
    [...ficha.matchAll(/SELECT '([^']+)', '([^']+)',/g)].map((m) => [
      m[1],
      m[2],
    ]);
  const fichas = new Map<string, string[][]>();
  for (const consulta of [depois, antes]) {
    const caminho = `scripts/publicacao/consultas/${consulta}.sql`;
    const ficha = ler(caminho);
    assert.equal(contarStatements(ficha), 1);
    assert.doesNotMatch(ficha, /\b(?:FROM|JOIN)\s+public\./i);
    const itens = itensDe(ficha);
    assert.equal(itens.length, 9);
    fichas.set(consulta, itens);
    assert.deepEqual(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens.map(([i]) => i),
    );
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${consulta}\n`,
      ),
    );
    assert.equal(workflow.split(`"${caminho}"`).length - 1, 2);
  }
  // As duas fichas so divergem no esperado do que a migration muda.
  const doAntes = new Map(
    (fichas.get(antes) ?? []).map(([item, esperado]) => [item, esperado]),
  );
  const diferentes = (fichas.get(depois) ?? [])
    .map(([item, esperado]) => [item, esperado, doAntes.get(item)])
    .filter(([, a, b]) => a !== b);
  assert.deepEqual(diferentes, [
    ["public_profiles: authenticated le full_name", "nao", "sim"],
    ["public_profiles: anon le full_name", "nao", "sim"],
    [
      "public_profiles: SELECT da tabela inteira para anon e authenticated",
      "nao",
      "sim",
    ],
    ["public_profiles: grants por coluna (quantos)", "10", "0"],
  ]);
  assert.match(
    workflow,
    /node tests\/banco\/rodar-isolado\.cjs tests\/banco\/o-nome-completo-so-o-painel-le-viva\.cjs/,
  );
  assert.ok(ler(PROVA_VIVA).includes(nome));
  const { provasDeObjetos } = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  );
  const lotes = provasDeObjetos.filter((p: { versoes: string[] }) =>
    p.versoes.includes(versao),
  );
  assert.equal(lotes.length, 1);
  assert.deepEqual(
    {
      consulta: lotes[0].consulta,
      versoes: lotes[0].versoes,
      ausenciaConfirmadaPor: lotes[0].ausenciaConfirmadaPor,
    },
    { consulta: depois, versoes: [versao], ausenciaConfirmadaPor: antes },
  );
});
