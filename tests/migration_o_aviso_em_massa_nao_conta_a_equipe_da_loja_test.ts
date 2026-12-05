// @ts-nocheck
/* eslint-disable security/detect-object-injection -- as chaves sao os dois nomes de funcao constantes deste arquivo (T e C), nunca entrada externa. */
// O AVISO EM MASSA NAO CONTA A EQUIPE DA LOJA — prova offline do par 20261693000000 + rollback.
// O COMPORTAMENTO (o aparelho da equipe fora dos quatro publicos, contagem = envio, visitante sem conta dentro, UUID igual, pre-voo,
// rollback, reaplicar, fichas 8e/22a/246a/246b) e' provado em tests/banco/o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs.
// Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo de cada funcao tem de ser o vigente (o da 20261199000000) mais SO o filtro declarado; o corpo do rollback tem de
// ser o vigente BYTE A BYTE; o filtro tem de ser o MESMO nas duas (o numero do botao = o que o envio alcanca); atributos e ACL nao mudam
// (nenhum GRANT/REVOKE); o pre-voo vem antes das trocas e a conferencia depois; sem BEGIN/COMMIT de nivel superior.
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
const VERSAO = "20261693000000";
const NOME = `${VERSAO}_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql`;
const NOME_VIGENTE = "20261199000000_portas_do_painel_exigem_admin_atual.sql";
const ler = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).replace(
    /\r\n/g,
    "\n",
  );
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const limpo = (s) => removerRuido(s).replace(/\s+/g, " ");
const md5 = (s) => createHash("md5").update(s).digest("hex");

const T = "get_segmented_push_targets";
const C = "get_segmented_push_count";
const H = {
  [T]: {
    vigente: "404f93b98fdc97b3dde45ac30fa799eb",
    novo: "fe7d2420b79c03c2ee67bcd80cb6bd09",
  },
  [C]: {
    vigente: "e5f6b76afd6ec75df32f168d9942e209",
    novo: "d2c2b6da8d3e760119ee59fc3b4a2b0b",
  },
};
const A = "246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado";
const B = "246b-antes-o-aviso-em-massa-nao-conta-a-equipe-base-vigente";
const PERFIL =
  "NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))";
const AUTH =
  "NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'))";

/** O corpo (entre as aspas de dolar) do UM `CREATE OR REPLACE FUNCTION public.<nome>(` do arquivo. */
function corpoDe(sql, nome) {
  const marca = `CREATE OR REPLACE FUNCTION public.${nome}(`;
  assert.equal(sql.split(marca).length - 1, 1, `uma definicao de ${nome}`);
  const ini = sql.indexOf(marca);
  const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini));
  const abre = ini + m.index + m[0].length;
  return sql.slice(abre, sql.indexOf(m[1], abre));
}
/** A funcao inteira (do CREATE ao `$$;`) do arquivo. */
function funcaoDe(sql, nome) {
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  return sql.slice(ini, sql.indexOf("\n$$;\n", ini) + "\n$$;\n".length);
}
const VIGENTE = {
  [T]: corpoDe(ler(NOME_VIGENTE), T),
  [C]: corpoDe(ler(NOME_VIGENTE), C),
};
const NOVO = { [T]: corpoDe(migration, T), [C]: corpoDe(migration, C) };

Deno.test("1693: avaliarFase0 nao recusa o par migration+rollback", () => {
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

Deno.test("1693: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout", () => {
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(migration)).achados,
    [],
  );
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(rollback)).achados,
    [],
  );
  for (const sql of [migration, rollback])
    assert.ok(sql.includes("SET LOCAL lock_timeout = '5s';"));
});

Deno.test("1693: os md5 conhecidos sao os dos corpos REAIS: os vigentes (20261199000000) e os novos", () => {
  for (const fn of [T, C]) {
    assert.equal(md5(VIGENTE[fn]), H[fn].vigente, `${fn} vigente`);
    assert.equal(md5(NOVO[fn]), H[fn].novo, `${fn} novo`);
  }
});

Deno.test("1693: cada corpo novo e' o vigente com SO o filtro da equipe (os dois NOT EXISTS em vip, inactive, new e all), o parentese do inactive e o comentario", () => {
  for (const fn of [T, C]) {
    const fecha = fn === C ? ")" : "";
    let voltando = NOVO[fn];
    const tira = (de, para, vezes = 1) => {
      assert.equal(
        voltando.split(de).length - 1,
        vezes,
        `${fn}: trecho ${vezes}x: ${de.slice(0, 80)}`,
      );
      voltando = voltando.split(de).join(para);
    };
    // o comentario do bloco novo
    const ini = voltando.indexOf(
      "    -- Publico de campanha (vip, inactive, new, all)",
    );
    assert.ok(ini > 0, `${fn}: sem o comentario do filtro`);
    const fim = voltando.indexOf(
      "    -- Case 1: Specific User (UUID format)\n",
      ini,
    );
    voltando = voltando.slice(0, ini) + voltando.slice(fim);
    // all/ELSE
    tira(
      `\n        WHERE ${PERFIL}\n          AND ${AUTH}${fecha};\n`,
      `${fecha};\n`,
    );
    // vip, inactive e new: o mesmo par de linhas, e o `)` + `;` (ou `));`) de antes
    tira(
      `\n          AND ${PERFIL}\n          AND ${AUTH}${fecha};\n`,
      `${fecha};\n`,
      3,
    );
    tira("        WHERE (s.user_id IN (\n", "        WHERE s.user_id IN (\n");
    tira(
      "              AND o.id IS NULL\n        ))",
      "              AND o.id IS NULL\n        )",
    );
    assert.equal(
      voltando,
      VIGENTE[fn],
      `${fn}: o resto do corpo nao e' o vigente`,
    );
  }
});

Deno.test("1693: o filtro e' o MESMO nas duas funcoes, 4 vezes cada (vip, inactive, new, all), e o UUID nao o leva", () => {
  for (const fn of [T, C]) {
    assert.equal(NOVO[fn].split(PERFIL).length - 1, 4, `${fn}: perfil`);
    assert.equal(NOVO[fn].split(AUTH).length - 1, 4, `${fn}: auth`);
    const uuid = NOVO[fn].slice(
      NOVO[fn].indexOf("-- Case 1:"),
      NOVO[fn].indexOf("-- Case 2:"),
    );
    assert.ok(!uuid.includes("NOT EXISTS"), `${fn}: o UUID ganhou filtro`);
    assert.doesNotMatch(
      limpo(NOVO[fn]),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE)\b/i,
    );
  }
});

Deno.test("1693: so aditiva: sem DROP, ALTER, GRANT, REVOKE nem escrita; pre-voo antes das duas trocas e conferencia depois", () => {
  assert.doesNotMatch(
    limpo(migration),
    /\b(DROP|ALTER|TRUNCATE|GRANT|REVOKE|INSERT INTO|DELETE FROM|UPDATE public)\b/i,
  );
  const codigo = migration
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  assert.equal(codigo.split("CREATE OR REPLACE FUNCTION").length - 1, 2);
  const pre = codigo.indexOf("$preflight_20261693$");
  const conf = codigo.indexOf("$conferencia_20261693$");
  for (const fn of [T, C]) {
    const i = codigo.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    assert.ok(
      pre < i && i < conf,
      `${fn}: fora da ordem pre-voo -> troca -> conferencia`,
    );
  }
});

Deno.test("1693: o rollback devolve os corpos da 20261199000000 BYTE A BYTE, exige os desta e confere os vigentes depois", () => {
  for (const fn of [T, C]) {
    assert.equal(corpoDe(rollback, fn), VIGENTE[fn]);
    assert.ok(
      rollback.includes(funcaoDe(ler(NOME_VIGENTE), fn)),
      `o rollback nao carrega a funcao ${fn} da 20261199000000 inteira`,
    );
    assert.ok(
      rollback.includes(
        `('public.${fn}(text,numeric,integer)', '${H[fn].novo}')`,
      ),
      `o pre-voo do rollback exige o corpo novo de ${fn}`,
    );
    assert.ok(
      rollback.includes(
        `('public.${fn}(text,numeric,integer)', '${H[fn].vigente}')`,
      ),
      `a conferencia do rollback exige o vigente de ${fn}`,
    );
  }
  assert.doesNotMatch(
    limpo(rollback),
    /\b(DROP|ALTER|TRUNCATE|GRANT|REVOKE|INSERT INTO|DELETE FROM|UPDATE public)\b/i,
  );
});

Deno.test("1693: o pre-voo cita (vigente, desta) das duas, recusa por conteudo, atributos, ACL e leitura de auth.users", () => {
  for (const fn of [T, C])
    assert.ok(
      migration.includes(
        `('public.${fn}(text,numeric,integer)', '${H[fn].vigente}', '${H[fn].novo}')`,
      ),
    );
  for (const marca of [
    "B1_BASELINE_DIVERGENT: corpo vivo de %",
    "B1_BASELINE_DIVERGENT: atributos de %",
    "B1_BASELINE_DIVERGENT: ACL de %",
    "B1_BASELINE_DIVERGENT: o dono de % nao le public.profiles ou auth.users",
    "'auth.users.raw_app_meta_data'",
    "'public.profiles.role'",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1693: scripts/db-apply.cjs tem entrada NOVA para as duas funcoes, e cada marcador aparece o numero de vezes declarado", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.deepEqual(
    entrada.map((e) => e.funcao),
    [T, C],
  );
  for (const e of entrada)
    for (const m of e.esperado)
      assert.equal(
        NOVO[e.funcao].split(m.texto).length - 1,
        m.vezes,
        `${e.funcao}: marcador ${m.texto}`,
      );
});

Deno.test("1693: publicacao: lote de apply normal 246a/246b, rol fechado (7 e 8 linhas), cita os md5 certos, registrado nos workflows e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261693000000");
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const a = lerRepo(`scripts/publicacao/consultas/${A}.sql`);
  const b = lerRepo(`scripts/publicacao/consultas/${B}.sql`);
  for (const fn of [T, C]) {
    assert.ok(a.includes(`'${H[fn].novo}'`) && !b.includes(`'${H[fn].novo}'`));
    assert.ok(
      b.includes(`'${H[fn].vigente}'`) && !a.includes(`'${H[fn].vigente}'`),
    );
  }
  for (const sql of [a, b]) {
    assert.doesNotMatch(
      limpo(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
    // nenhuma das duas le auth.users nem chama as funcoes medidas
    assert.doesNotMatch(limpo(sql), /\bauth\.users\b/i);
    assert.doesNotMatch(limpo(sql), /get_segmented_push_\w+\(/i);
  }
  // A 246a so le catalogo; a 246b le UMA contagem agregada (nunca devolve linha de inscricao).
  assert.doesNotMatch(
    limpo(a),
    /\bFROM\s+(public\.)?(push_subscriptions|profiles|marketplace_orders)\b/i,
  );
  assert.match(
    limpo(b),
    /SELECT count\(\*\) AS total FROM public\.push_subscriptions s/,
  );
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql, n] of [
    [A, a, 7],
    [B, b, 8],
  ]) {
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome);
    assert.equal(rol.length, n, `${nome}: rol fechado de ${n} linhas`);
    for (const item of rol)
      assert.ok(sql.includes(`'${item}'`), `${nome}: falta a linha ${item}`);
  }
  for (const wf of [
    ".github/workflows/conferir-banco-da-loja.yml",
    ".github/workflows/rpc-ci.yml",
  ])
    for (const nome of [A, B])
      assert.ok(lerRepo(wf).includes(nome), `${wf} nao registra ${nome}`);
  const liberacao = lerRepo("scripts/frota/publicar-release.mjs");
  assert.ok(liberacao.includes(`"${A}"`) && liberacao.includes(`"${B}"`));
  const prova =
    "tests/banco/o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs";
  assert.equal(
    lerRepo(".github/workflows/rpc-ci.yml").split(prova).length - 1,
    1,
    "a prova tem UM passo no rpc-ci",
  );
  const viva = lerRepo(prova);
  for (const marca of [
    "desfazerAvisoSemAEquipeNaTransacao",
    "await rodarControleEMutantesDaEquipe(cliente)",
    `"${A}"`,
    `"${B}"`,
  ])
    assert.ok(viva.includes(marca), `a prova viva nao tem ${marca}`);
});

Deno.test("1693: as fichas antecessoras aceitam os corpos novos (8e as duas, 22a a contagem) e a 22b nunca", () => {
  const semComentario = (rel) =>
    lerRepo(rel)
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
  const e8 = semComentario(
    "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
  );
  for (const fn of [T, C])
    assert.ok(
      e8.includes(`('${fn}', '${H[fn].novo}', '${VERSAO}')`),
      `8e nao aceita o corpo novo de ${fn}`,
    );
  assert.ok(
    semComentario(
      "scripts/publicacao/consultas/22a-conferir-portas-do-banco-aplicado.sql",
    ).includes(
      `CASE WHEN f.m = '${H[C].novo}' THEN '${H[C].vigente}' ELSE f.m END`,
    ),
  );
  assert.ok(
    !lerRepo(
      "scripts/publicacao/consultas/22b-antes-portas-do-banco-estado-vigente.sql",
    ).includes(H[C].novo),
  );
});

Deno.test("1693: a cadeia de posteriores conhece a migration: sucessoras-da-99, o helper, e as provas do lote 22 e da 8e a desfazem antes", () => {
  const suc = lerRepo("tests/banco/sucessoras-da-99.cjs");
  assert.ok(suc.includes(`"${NOME}"`));
  assert.ok(suc.includes(`["${NOME}", 2]`));
  const helper = lerRepo(
    "tests/banco/o-aviso-em-massa-nao-conta-a-equipe-posterior.cjs",
  );
  for (const fn of [T, C])
    assert.ok(helper.includes(H[fn].vigente) && helper.includes(H[fn].novo));
  for (const prova of [
    "tests/banco/portas-do-banco-viva.cjs",
    "tests/banco/portas-do-banco-portao-viva.cjs",
    "tests/banco/portao-8e-aceita-sucessoras-viva.cjs",
  ])
    assert.ok(
      lerRepo(prova).includes("desfazerAvisoSemAEquipeNaTransacao"),
      `${prova} nao desfaz a 20261693000000 antes`,
    );
  const estoque = lerRepo("tests/banco/estoque-do-painel-portao-viva.cjs");
  assert.equal(estoque.split(`"${NOME}"`).length - 1, 2);
});
