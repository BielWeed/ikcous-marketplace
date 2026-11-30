// @ts-nocheck
// O INICIO COMPARA O MES ANTERIOR ATE A MESMA HORA — prova offline do par 20261398000000 + rollback (caçada de 28/10/2026).
// O COMPORTAMENTO (dia 1 e dia 15 cortam o ultimo dia dos mesmos dias do mes anterior na hora de agora; a venda na hora exata
// entra; dia 29/30/31 que nao existe no mes anterior nao corta; fevereiro de 28 e 29 dias; virada de ano; o resto do Inicio
// nao muda; pre-voo, ACL, rollback, atomicidade e idempotencia) e' provado em
// tests/banco/o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-viva.cjs. Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo tem de ser o da 20261390000000 com SO as tres trocas declaradas (a variavel v_mes_ant_tem_o_dia, a
// conta dela e a condicao de receita_mes_anterior); o corpo do rollback tem de ser o da 20261390000000 BYTE A BYTE; os atributos
// e a ACL nao podem mudar (nenhum GRANT/REVOKE); o pre-voo vem antes da troca e a conferencia depois; sem BEGIN/COMMIT de nivel
// superior; o formato do JSON e' o mesmo; a funcao alimenta a tela inicial de TODAS as lojas, entao um erro de copia derruba o
// Inicio.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const DIR = new URL("../", import.meta.url);
const NOME =
  "20261398000000_o_inicio_compara_o_mes_anterior_ate_a_mesma_hora.sql";
const VIGENTE = "20261390000000_o_lucro_do_inicio_conta_o_mes_inteiro.sql";
const ler = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).replace(
    /\r\n/g,
    "\n",
  );
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const migrationVigente = ler(VIGENTE);
const limpo = (s) => removerRuido(s).replace(/\s+/g, " ");
const md5 = (s) => createHash("md5").update(s).digest("hex");

const H_VIGENTE = "b4aa318b777824bd49aab4175d9133f8";
const H_NOVO = "01d29aedf98b7f95851c1a1001b5c7ca";

/** O corpo (entre as aspas de dolar) do UM `CREATE OR REPLACE FUNCTION public.painel_inicio(` do arquivo. */
function corpoDe(sql) {
  const marca = "CREATE OR REPLACE FUNCTION public.painel_inicio(";
  assert.equal(
    sql.split(marca).length - 1,
    1,
    "uma definicao de painel_inicio",
  );
  const ini = sql.indexOf(marca);
  const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini));
  const abre = ini + m.index + m[0].length;
  return sql.slice(abre, sql.indexOf(m[1], abre));
}
const CORPO_VIGENTE = corpoDe(migrationVigente);
const CORPO_NOVO = corpoDe(migration);

// As tres trocas: o corpo novo e' EXATAMENTE o vigente com elas.
const TROCAS = [
  [
    "  v_mes_fim date;\n",
    "  v_mes_fim date;\n  v_mes_ant_tem_o_dia boolean;\n",
  ],
  [
    "  v_mes_ant_fim := LEAST(v_mes_ant_inicio + (v_hoje - v_mes_inicio), v_mes_inicio - 1);\n",
    "  v_mes_ant_fim := LEAST(v_mes_ant_inicio + (v_hoje - v_mes_inicio), v_mes_inicio - 1);\n" +
      "  -- O dia de hoje existe no mês anterior? Dia 31 contra um mês de 28, 29 ou 30 dias: não existe, e o mês\n" +
      "  -- anterior vale inteiro (o último dia dele, sem corte de hora), como sempre valeu.\n" +
      "  v_mes_ant_tem_o_dia := v_mes_ant_inicio + (v_hoje - v_mes_inicio) <= v_mes_inicio - 1;\n",
  ],
  [
    "      'receita_mes_anterior', (SELECT COALESCE(sum(total), 0) FROM v WHERE dia BETWEEN v_mes_ant_inicio AND v_mes_ant_fim),\n",
    "      -- O mês de hoje só vai até agora: o último dia dos mesmos dias do mês anterior também, até a MESMA hora\n" +
      "      -- (20261398000000), como a semana passada (20261228000000) e o período do CRM (20261232000000).\n" +
      "      'receita_mes_anterior', (SELECT COALESCE(sum(total), 0) FROM v\n" +
      "                                WHERE dia BETWEEN v_mes_ant_inicio AND v_mes_ant_fim\n" +
      "                                  AND (dia < v_mes_ant_fim OR NOT v_mes_ant_tem_o_dia\n" +
      "                                       OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)),\n",
  ],
];

Deno.test("avaliarFase0 nao recusa o par migration+rollback", () => {
  const res = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assert.equal(
    res.recusado,
    false,
    `motivos: ${(res.motivos || []).join("; ")}`,
  );
});

Deno.test("nenhum arquivo do par abre ou fecha transacao de nivel superior (regra da casa: o aplicador abre a transacao)", () => {
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(migration)).achados,
    [],
  );
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(rollback)).achados,
    [],
  );
});

Deno.test("o corpo vigente e' o da 20261390 (md5 conhecido) e o corpo novo e' ele com SO as tres trocas declaradas, md5 dos dois conhecido; trocar de volta devolve o vigente byte a byte", () => {
  assert.equal(md5(CORPO_VIGENTE), H_VIGENTE);
  let esperado = CORPO_VIGENTE;
  for (const [de, para] of TROCAS) {
    assert.equal(
      esperado.split(de).length - 1,
      1,
      `o trecho antigo existe UMA vez: ${de.slice(0, 60)}`,
    );
    esperado = esperado.replace(de, () => para);
  }
  assert.equal(CORPO_NOVO, esperado, "corpo novo = vigente + as tres trocas");
  assert.equal(md5(CORPO_NOVO), H_NOVO);
  assert.notEqual(H_NOVO, H_VIGENTE);
  let volta = CORPO_NOVO;
  for (const [de, para] of [...TROCAS].reverse())
    volta = volta.replace(para, () => de);
  assert.equal(volta, CORPO_VIGENTE, "desfazer as trocas devolve o vigente");
  // o que NAO pode ter mudado: as chaves do JSON (as secoes do Inicio) e as travas de admin
  for (const chave of [
    "'hoje'",
    "'receita'",
    "'receita_semana_passada'",
    "'mes'",
    "'receita_mes_anterior'",
    "'lucro_estimado'",
    "'saldo_total'",
    "'a_receber_7d'",
    "'a_pagar_7d'",
    "'contas_vencidas'",
    "'pendencias'",
    "'estoque_baixo'",
    "'serie_14d'",
  ])
    assert.equal(
      CORPO_NOVO.split(chave).length,
      CORPO_VIGENTE.split(chave).length,
      `a chave ${chave} mudou de numero de ocorrencias`,
    );
  assert.equal(CORPO_NOVO.split("IF NOT public.is_admin() THEN").length - 1, 1);
  assert.equal(
    CORPO_NOVO.split("IF NOT public.is_admin_atual() THEN").length - 1,
    1,
  );
  // a regra de estoque baixo do lote 17, o corte da semana passada da 228 e o lucro do mes inteiro da 390 sobrevivem
  assert.ok(CORPO_NOVO.includes("<= COALESCE(p.estoque_minimo, 5))"));
  assert.ok(
    CORPO_NOVO.includes(
      "v_lucro := (public.fin_dre(v_mes_inicio, v_mes_fim) ->> 'lucro_liquido')::numeric;",
    ),
  );
  assert.equal(
    CORPO_NOVO.split(
      "AND (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
    ).length - 1,
    1,
    "o corte da semana passada segue exatamente uma vez",
  );
});

Deno.test("a regra nova: SO o ultimo dia dos mesmos dias do mes anterior corta na hora de agora, na MESMA forma do chip da semana passada (America/Sao_Paulo, ::time <= v_hora); o dia que nao existe no mes anterior nao corta; a janela do mes anterior nao muda", () => {
  // a janela dos mesmos dias (LEAST) e as colunas lidas seguem iguais
  assert.ok(
    CORPO_NOVO.includes(
      "v_mes_ant_fim := LEAST(v_mes_ant_inicio + (v_hoje - v_mes_inicio), v_mes_inicio - 1);",
    ),
  );
  assert.ok(
    CORPO_NOVO.includes("WHERE dia BETWEEN v_mes_ant_inicio AND v_mes_ant_fim"),
  );
  // a condicao usa o MESMO relogio e o MESMO fuso das outras duas (semana passada e CRM), com <= (a hora exata entra)
  assert.ok(
    CORPO_NOVO.includes(
      "OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
    ),
  );
  assert.ok(
    CORPO_NOVO.includes(
      "v_hora time := (now() AT TIME ZONE 'America/Sao_Paulo')::time;",
    ),
  );
  assert.doesNotMatch(CORPO_NOVO, /AT TIME ZONE 'UTC'|CURRENT_TIME|localtime/i);
  // o dia existe quando hoje (dia do mes) <= dias do mes anterior: aritmetica de DATA, sem fuso, igual ao LEAST
  assert.ok(
    CORPO_NOVO.includes(
      "v_mes_ant_tem_o_dia := v_mes_ant_inicio + (v_hoje - v_mes_inicio) <= v_mes_inicio - 1;",
    ),
  );
  // receita, pedidos e ticket do mes seguem ate hoje (intocados)
  assert.equal(
    CORPO_NOVO.split("BETWEEN v_mes_inicio AND v_hoje").length - 1,
    3,
  );
  assert.equal(
    CORPO_NOVO.split("BETWEEN v_mes_inicio AND v_hoje").length,
    CORPO_VIGENTE.split("BETWEEN v_mes_inicio AND v_hoje").length,
  );
  // so UMA leitura de receita_mes_anterior e a variavel nova so aparece nos tres lugares que a usam (declaracao, conta e condicao)
  assert.equal(CORPO_NOVO.split("'receita_mes_anterior'").length - 1, 1);
  assert.equal(CORPO_NOVO.split("v_mes_ant_tem_o_dia").length - 1, 3);
});

Deno.test("scripts/db-apply.cjs tem entrada NOVA para a 20261398000000 (sem ela a migration sai PULADA, codigo 2), cada marcador com a contagem exata 1", () => {
  const src = lerRepo("scripts/db-apply.cjs");
  const i = src.indexOf(`"${NOME}": {`);
  assert.ok(i > 0, "sem entrada em VERIFICACOES");
  const entrada = src.slice(i, src.indexOf("\n  },", i));
  assert.ok(entrada.includes('funcao: "painel_inicio"'));
  assert.ok(!/vezes:\s*[02-9]/.test(entrada), "todas as contagens sao 1");
  for (const trecho of [
    "v_mes_ant_tem_o_dia boolean;",
    "v_mes_ant_tem_o_dia := v_mes_ant_inicio + (v_hoje - v_mes_inicio) <= v_mes_inicio - 1;",
    "AND (dia < v_mes_ant_fim OR NOT v_mes_ant_tem_o_dia",
    "OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
    "AND (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
    "v_lucro := (public.fin_dre(v_mes_inicio, v_mes_fim) ->> 'lucro_liquido')::numeric;",
    "<= COALESCE(p.estoque_minimo, 5))",
    "IF NOT public.is_admin() THEN",
    "IF NOT public.is_admin_atual() THEN",
  ]) {
    assert.ok(entrada.includes(trecho), trecho);
    assert.equal(CORPO_NOVO.split(trecho).length - 1, 1, trecho);
  }
});

Deno.test("o rollback recria o corpo VIGENTE byte a byte, com o mesmo md5 que o pre-voo e a conferencia declaram", () => {
  assert.equal(corpoDe(rollback), CORPO_VIGENTE);
  assert.equal(md5(corpoDe(rollback)), H_VIGENTE);
  for (const sql of [migration, rollback])
    for (const h of [H_VIGENTE, H_NOVO]) assert.ok(sql.includes(`'${h}'`), h);
  assert.ok(!corpoDe(rollback).includes("v_mes_ant_tem_o_dia"));
});

Deno.test("so um CREATE OR REPLACE FUNCTION em cada arquivo, com a MESMA assinatura e os MESMOS atributos (SECURITY DEFINER, plpgsql, STABLE, search_path=public); nada de GRANT, REVOKE, DROP, ALTER, DML nem tabela nova fora do corpo", () => {
  const cabecalho =
    "CREATE OR REPLACE FUNCTION public.painel_inicio()\n" +
    " RETURNS jsonb\n" +
    " LANGUAGE plpgsql\n" +
    " STABLE SECURITY DEFINER\n" +
    " SET search_path TO 'public'\n" +
    "AS $$";
  for (const sql of [migration, rollback]) {
    assert.equal(
      sql.split("\nCREATE OR REPLACE FUNCTION").length - 1,
      1,
      "uma funcao por arquivo",
    );
    assert.ok(sql.includes(cabecalho), "assinatura e atributos de sempre");
    const fora = limpo(sql.replace(corpoDe(sql), ""));
    assert.doesNotMatch(fora, /\b(GRANT|REVOKE)\b/i);
    assert.doesNotMatch(
      fora,
      /\b(DROP|ALTER|INSERT|UPDATE|DELETE|TRUNCATE)\b/i,
    );
    assert.doesNotMatch(
      fora,
      /\bCREATE\s+(TABLE|POLICY|INDEX|TRIGGER|VIEW)\b/i,
    );
    assert.doesNotMatch(fora, /\b(VOLATILE|IMMUTABLE|SECURITY INVOKER)\b/i);
    assert.doesNotMatch(sql, /RAISE\s+(NOTICE|WARNING|INFO|LOG|DEBUG)/i);
  }
  assert.ok(migrationVigente.includes(cabecalho));
});

Deno.test("o pre-voo vem antes da troca do corpo, aceita SO os dois corpos, a ACL de hoje e confere atributos, dono, funcoes que o corpo le e fotografa o registro inteiro; a conferencia vem depois e recusa o resto", () => {
  const iPre = migration.indexOf("DO $preflight_20261398$");
  const fimPre = migration.indexOf("END $preflight_20261398$;");
  const iCria = migration.indexOf("\nCREATE OR REPLACE FUNCTION");
  const iConf = migration.indexOf("DO $conferencia_20261398$");
  assert.ok(iPre >= 0 && fimPre > iPre && fimPre < iCria && iCria < iConf);
  // so SET LOCAL de timeout antes do pre-voo (nada que escreva)
  assert.ok(
    migration.indexOf("SET LOCAL lock_timeout = '5s';") >= 0 &&
      migration.indexOf("SET LOCAL lock_timeout = '5s';") < iPre,
  );
  const pre = migration.slice(iPre, fimPre);
  for (const trecho of [
    "to_regprocedure('public.painel_inicio()')",
    "md5(replace(p.prosrc, E'\\r', ''))",
    `('public.painel_inicio()', '${H_VIGENTE}', '${H_NOVO}')`,
    "v_hash NOT IN (r.hash_vigente, r.hash_desta)",
    "p.prosecdef",
    "p.provolatile = 's'",
    "NOT p.proretset",
    "p.proconfig = ARRAY['search_path=public']::text[]",
    "pg_get_function_arguments(p.oid) = ''",
    "pg_get_function_result(p.oid) = 'jsonb'",
    "p.proowner = (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.is_admin_atual()'))",
    "<> 1",
    "'public.fin_dre(date,date)'",
    "'public.fin__hoje()'",
    "'public.crm__vendas(timestamptz)'",
    "'public.is_admin_atual()'",
    "aclexplode(coalesce(p.proacl, acldefault('f', p.proowner)))",
    "g.grantee = 0",
    "has_function_privilege('anon', v_oid, 'EXECUTE')",
    "NOT (NOT v_public AND NOT v_anon AND v_auth AND v_servico)",
    "to_jsonb(p) - 'prosrc'",
    "set_config('ikcous.inicio398_atributos'",
    "RAISE EXCEPTION 'B1_BASELINE_DIVERGENT:",
  ])
    assert.ok(pre.includes(trecho), trecho);
  const conf = migration.slice(iConf);
  for (const trecho of [
    `v_hash IS DISTINCT FROM '${H_NOVO}'`,
    "(to_jsonb(p) - 'prosrc') = current_setting('ikcous.inicio398_atributos')::jsonb",
    "aclexplode(coalesce(p.proacl, acldefault('f', p.proowner)))",
    "g.privilege_type = 'EXECUTE' AND g.grantee = 0",
    "has_function_privilege('anon', v_oid, 'EXECUTE')",
    "NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')",
    "NOT has_function_privilege('service_role', v_oid, 'EXECUTE')",
    "RAISE EXCEPTION 'conferencia 20261398:",
  ])
    assert.ok(conf.includes(trecho), trecho);
});

Deno.test("o rollback tem pre-voo (so aceita o corpo desta migration) e conferencia (o corpo volta ao vigente, atributos e ACL intactos); nunca da EXECUTE a anon ou PUBLIC", () => {
  const iPre = rollback.indexOf("DO $preflight_rollback_20261398$");
  const iCria = rollback.indexOf("\nCREATE OR REPLACE FUNCTION");
  const iConf = rollback.indexOf("DO $conferencia_rollback_20261398$");
  assert.ok(iPre >= 0 && iPre < iCria && iCria < iConf);
  const pre = rollback.slice(iPre, iCria);
  assert.ok(pre.includes(`'${H_NOVO}'`));
  assert.ok(pre.includes("v_hash IS DISTINCT FROM r.hash_desta"));
  assert.ok(pre.includes("RAISE EXCEPTION 'B1_BASELINE_DIVERGENT:"));
  assert.ok(pre.includes("g.grantee = 0") || pre.includes("a.grantee = 0"));
  const conf = rollback.slice(iConf);
  assert.ok(conf.includes(`v_hash IS DISTINCT FROM '${H_VIGENTE}'`));
  assert.ok(
    conf.includes(
      "(to_jsonb(p) - 'prosrc') = current_setting('ikcous.inicio398_atributos')::jsonb",
    ),
  );
  assert.doesNotMatch(
    limpo(rollback.replace(corpoDe(rollback), "")),
    /GRANT|REVOKE/i,
  );
});

Deno.test("a cadeia 99 -> 12 -> 28 -> 390 -> 398 esta declarada: o cabecalho cita a ordem de desfazer, a 8e, a 17a, a 30a e a 97a aceitam a 398 como sucessora, e a lista de sucessoras da 99 a inclui", () => {
  for (const trecho of ["ROLLBACK MANUAL", "20261390000000", "ANTES"])
    assert.ok(migration.includes(trecho), trecho);
  const c8e = lerRepo(
    "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
  );
  assert.ok(c8e.includes(`('painel_inicio', '${H_NOVO}', '20261398000000')`));
  assert.ok(
    c8e.includes(`('painel_inicio', '${H_VIGENTE}', '20261390000000')`),
  );
  const sucessoras = lerRepo("tests/banco/sucessoras-da-99.cjs");
  assert.ok(sucessoras.includes(NOME));
  const c17a = lerRepo(
    "scripts/publicacao/consultas/17a-conferir-estoque-do-painel-aplicado.sql",
  );
  assert.ok(c17a.includes("20261398"), "a 17a cita a 20261398000000");
  const c30a = lerRepo(
    "scripts/publicacao/consultas/30a-conferir-numeros-do-painel-aplicado.sql",
  );
  assert.ok(c30a.includes(`'${H_NOVO}'`), "a 30a aceita o corpo da 398");
  const c97a = lerRepo(
    "scripts/publicacao/consultas/97a-conferir-o-lucro-do-inicio-conta-o-mes-inteiro-aplicado.sql",
  );
  assert.ok(c97a.includes(`'${H_NOVO}'`), "a 97a aceita o corpo da 398");
  for (const antes of [
    "scripts/publicacao/consultas/30b-antes-numeros-do-painel-corpos-vigentes.sql",
    "scripts/publicacao/consultas/97b-antes-o-lucro-do-inicio-conta-o-mes-inteiro-base-vigente.sql",
  ])
    assert.ok(!lerRepo(antes).includes(H_NOVO), `${antes}: nunca cita a 398`);
});

Deno.test("so a baseline, a 20261199, a 20261212, a 20261228, a 20261390, este par e a 20261399300000 (o estorno em andamento, par proprio) definem painel_inicio; depois da 20261390 so esta e a 20261399300000 a redefinem", () => {
  const todas = [...Deno.readDirSync(new URL("supabase/migrations/", DIR))]
    .map((e) => e.name)
    .filter((n) => n.endsWith(".sql") && !n.startsWith("_"));
  const posteriores = [];
  for (const n of todas)
    if (
      n.replace(/^rollback-manual-/, "").slice(0, 14) > "20261390000000" &&
      /create (?:or replace )?function public\.painel_inicio\b/.test(
        limpo(ler(n)).toLowerCase(),
      )
    )
      posteriores.push(n);
  const SUCESSORA_3993 =
    "20261399300000_o_estorno_em_andamento_nao_e_conta_vencida.sql";
  const SUCESSORA_1402 =
    "20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql";
  // A 20261688000000 (o Inicio desconta o que pode ja ter saido) sucede a 1402: par proprio.
  const SUCESSORA_1688 =
    "20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql";
  assert.deepEqual(posteriores.sort(), [
    NOME,
    SUCESSORA_3993,
    SUCESSORA_1402,
    SUCESSORA_1688,
    `rollback-manual-${NOME}`,
    `rollback-manual-${SUCESSORA_3993}`,
    `rollback-manual-${SUCESSORA_1402}`,
    `rollback-manual-${SUCESSORA_1688}`,
  ]);
});

Deno.test("publicacao: lote unico de apply normal (116a/116b), rol fechado de 4 linhas, consultas so leem catalogo e citam os md5 certos, registrado nos dois workflows", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) =>
    p.versoes.includes("20261398000000"),
  );
  assert.equal(lote.length, 1, "UM lote para a 20261398000000");
  assert.deepEqual(lote[0].versoes, ["20261398000000"]);
  assert.equal(
    lote[0].consulta,
    "116a-conferir-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-aplicado",
  );
  assert.equal(
    lote[0].ausenciaConfirmadaPor,
    "116b-antes-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-base-vigente",
  );
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const a = lerRepo(`scripts/publicacao/consultas/${lote[0].consulta}.sql`);
  const b = lerRepo(
    `scripts/publicacao/consultas/${lote[0].ausenciaConfirmadaPor}.sql`,
  );
  assert.ok(a.includes(`'${H_NOVO}'`) && !a.includes(`'${H_VIGENTE}'`));
  assert.ok(b.includes(`'${H_VIGENTE}'`) && !b.includes(`'${H_NOVO}'`));
  for (const sql of [a, b]) {
    const semComentarios = limpo(sql);
    assert.doesNotMatch(
      semComentarios,
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.doesNotMatch(
      semComentarios,
      /\bFROM\s+(public\.)?(marketplace_orders|fin_lancamentos|profiles|produtos)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
  }
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const nome of [lote[0].consulta, lote[0].ausenciaConfirmadaPor]) {
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do lote literal lido do JSON do repositorio.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assert.equal(rol.length, 4, `${nome}: rol fechado de 4 linhas`);
    for (const item of rol)
      assert.ok(
        (nome.startsWith("116a") ? a : b).includes(`'${item}'`),
        `${nome}: item "${item}" fora do .sql`,
      );
  }
  assert.ok(
    lerRepo("scripts/frota/publicar-release.mjs").includes(
      `"${lote[0].consulta}"`,
    ),
  );
  for (const wf of [
    ".github/workflows/conferir-banco-da-loja.yml",
    ".github/workflows/rpc-ci.yml",
  ]) {
    const yaml = lerRepo(wf);
    assert.ok(yaml.includes(lote[0].consulta), `${wf}: falta a 116a`);
    assert.ok(
      yaml.includes(lote[0].ausenciaConfirmadaPor),
      `${wf}: falta a 116b`,
    );
  }
  assert.ok(
    lerRepo(".github/workflows/rpc-ci.yml").includes(
      "tests/banco/o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-viva.cjs",
    ),
    "o rpc-ci roda a prova viva da 398",
  );
});
