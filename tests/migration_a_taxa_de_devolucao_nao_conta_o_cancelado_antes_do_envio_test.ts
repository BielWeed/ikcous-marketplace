// @ts-nocheck
// A TAXA DE DEVOLUCAO NAO CONTA O CANCELADO ANTES DO ENVIO — prova offline do par 20261691000000 + rollback.
// O COMPORTAMENTO (10 vendas com 2 canceladas antes do envio = 0, o cancelado depois de enviado continua, a anulacao do balcao sai,
// pre-voo, ACL, rollback, atomicidade e idempotencia) e' provado em tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs.
// Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo tem de ser o vigente (crm_visao da 20261232000000) mais SO a linha declarada na turma; o corpo do rollback tem de
// ser o vigente BYTE A BYTE; atributos e ACL nao mudam (nenhum GRANT/REVOKE); sem BEGIN/COMMIT de nivel superior.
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
const VERSAO = "20261691000000";
const NOME = `${VERSAO}_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql`;
const NOME_VIGENTE =
  "20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql";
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

const H = {
  vigente: "0dfda3ea5129c6f8aabfcf0052fd2936",
  novo: "03f22ccab2125d9618948f3a7b0dff51",
};
const A =
  "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado";
const B =
  "244b-antes-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-base-vigente";
const LINHA =
  "       AND (o.status IS DISTINCT FROM 'cancelled' OR COALESCE(o.cancelled_after_shipping, false))\n";

/** O corpo (entre as aspas de dolar) do UM `CREATE OR REPLACE FUNCTION public.<nome>(` do arquivo. */
function corpoDe(sql, nome) {
  const marca = `CREATE OR REPLACE FUNCTION public.${nome}(`;
  assert.equal(sql.split(marca).length - 1, 1, `uma definicao de ${nome}`);
  const ini = sql.indexOf(marca);
  const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini));
  const abre = ini + m.index + m[0].length;
  return sql.slice(abre, sql.indexOf(m[1], abre));
}
const VIGENTE = corpoDe(ler(NOME_VIGENTE), "crm_visao");
const NOVO = corpoDe(migration, "crm_visao");

Deno.test("1691: avaliarFase0 nao recusa o par migration+rollback", () => {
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

Deno.test("1691: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout", () => {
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

Deno.test("1691: os md5 conhecidos sao os dos corpos REAIS: o vigente (20261232000000) e o novo", () => {
  assert.equal(md5(VIGENTE), H.vigente);
  assert.equal(md5(NOVO), H.novo);
});

Deno.test("1691: o corpo novo e o vigente com SO a linha da turma (e o comentario dela) e todo o resto igual", () => {
  const comentario =
    "       -- 20261691000000: o pedido cancelado ANTES de sair para o cliente nao entra na taxa (nem na base nem no devolvido); a venda do\n" +
    "       -- balcao anulada (cancelled + estornado) e cancelamento. O cancelado DEPOIS de enviado continua: o produto foi e voltou.\n";
  assert.equal(NOVO.split(comentario + LINHA).length - 1, 1);
  assert.equal(NOVO.replace(comentario + LINHA, ""), VIGENTE);
  // A linha entra na TURMA (a base da taxa), logo depois do filtro do periodo: o devolvido e' calculado so da turma.
  const turma = NOVO.slice(
    NOVO.indexOf("  ), turma AS ("),
    NOVO.indexOf("  ), devolvido AS ("),
  );
  assert.ok(turma.includes(LINHA), "a linha mora na turma");
  assert.ok(
    NOVO.slice(NOVO.indexOf("  ), devolvido AS (")).includes("FROM turma t"),
  );
  assert.doesNotMatch(
    limpo(NOVO),
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE)\b/i,
  );
});

Deno.test("1691: so aditiva: sem DROP, ALTER, GRANT, REVOKE nem escrita fora do CREATE OR REPLACE e dos DO de pre-voo e conferencia", () => {
  assert.doesNotMatch(
    limpo(migration),
    /\b(DROP|ALTER|TRUNCATE|GRANT|REVOKE|INSERT INTO|DELETE FROM|UPDATE public)\b/i,
  );
  const codigo = migration
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  assert.equal(codigo.split("CREATE OR REPLACE FUNCTION").length - 1, 1);
  assert.ok(
    codigo.indexOf("$preflight_20261691$") <
      codigo.indexOf("CREATE OR REPLACE FUNCTION"),
  );
  assert.ok(
    codigo.indexOf("CREATE OR REPLACE FUNCTION") <
      codigo.indexOf("$conferencia_20261691$"),
  );
});

Deno.test("1691: o rollback devolve o corpo da 20261232000000 BYTE A BYTE, exige o corpo desta e confere o vigente depois", () => {
  assert.equal(corpoDe(rollback, "crm_visao"), VIGENTE);
  assert.equal(md5(corpoDe(rollback, "crm_visao")), H.vigente);
  assert.ok(rollback.includes(`IS DISTINCT FROM '${H.novo}'`));
  assert.ok(rollback.includes(`IS DISTINCT FROM '${H.vigente}'`));
  const marca = "CREATE OR REPLACE FUNCTION public.crm_visao(";
  const doVigente = ler(NOME_VIGENTE);
  const fim = "\n$$;\n";
  const ini = doVigente.indexOf(marca);
  const funcao = doVigente.slice(ini, doVigente.indexOf(fim, ini) + fim.length);
  assert.ok(
    rollback.includes(funcao),
    "o rollback nao carrega a funcao da 20261232000000 inteira",
  );
});

Deno.test("1691: o pre-voo cita (vigente, desta), recusa por conteudo, atributos, ACL (com service_role) e coluna ausente", () => {
  assert.ok(
    migration.includes(
      `('public.crm_visao(date,date)', '${H.vigente}', '${H.novo}')`,
    ),
  );
  for (const marca of [
    "B1_BASELINE_DIVERGENT: corpo vivo de crm_visao",
    "B1_BASELINE_DIVERGENT: atributos de crm_visao",
    "B1_BASELINE_DIVERGENT: ACL de crm_visao",
    "B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem",
    "'marketplace_orders.cancelled_after_shipping'",
    "conferencia 20261691: service_role perdeu EXECUTE em crm_visao",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1691: scripts/db-apply.cjs tem entrada NOVA, e cada marcador aparece o numero de vezes declarado no corpo novo", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.equal(entrada.length, 1);
  assert.equal(entrada[0].funcao, "crm_visao");
  for (const m of entrada[0].esperado)
    assert.equal(
      NOVO.split(m.texto).length - 1,
      m.vezes,
      `marcador: ${m.texto}`,
    );
});

Deno.test("1691: publicacao: lote de apply normal 244a/244b, rol fechado (4 e 6 linhas), cita os md5 certos, registrado nos workflows e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261691000000");
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const a = lerRepo(`scripts/publicacao/consultas/${A}.sql`);
  const b = lerRepo(`scripts/publicacao/consultas/${B}.sql`);
  assert.ok(a.includes(`'${H.novo}'`) && !b.includes(`'${H.novo}'`));
  assert.ok(b.includes(`'${H.vigente}'`) && !a.includes(`'${H.vigente}'`));
  for (const sql of [a, b]) {
    assert.doesNotMatch(
      limpo(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
  }
  assert.doesNotMatch(
    limpo(a),
    /\bFROM\s+(public\.)?(marketplace_orders|devolucoes|order_refunds)\b/i,
  );
  assert.doesNotMatch(limpo(b), /\bpublic\.crm_visao\s*\(/);
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql, n] of [
    [A, a, 4],
    [B, b, 6],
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
  // A prova de comportamento e' a da taxa (UM passo no rpc-ci), e a rodada padrao dela roda os mutantes.
  const prova =
    "tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs";
  assert.equal(
    lerRepo(".github/workflows/rpc-ci.yml").split(prova).length - 1,
    1,
  );
  const texto = lerRepo(prova);
  for (const marca of [
    '"manter-cancelado-na-base"',
    'id: "cancelado-dez-vendas"',
    'id: "cancelado-depois-do-envio"',
    'id: "balcao-anulado"',
    'id: "M-rollback"',
    'id: "C-consultas"',
    "for (const nome of Object.keys(MUTANTES))",
  ])
    assert.ok(texto.includes(marca), `a prova viva nao tem ${marca}`);
});

Deno.test("1691: as fichas vizinhas que leem crm_visao aceitam o corpo novo (fora de comentario)", () => {
  for (const ficha of [
    "8e-conferir-92-a-202-aplicado",
    "30a-conferir-numeros-do-painel-aplicado",
    "33a-conferir-grade-do-crm-aplicado",
  ])
    assert.ok(
      lerRepo(`scripts/publicacao/consultas/${ficha}.sql`)
        .split("\n")
        .filter((l) => !l.trim().startsWith("--"))
        .some((l) => l.includes(`'${H.novo}'`)),
      `${ficha} nao aceita o corpo da 1691 (fora de comentario)`,
    );
});

Deno.test("1691: a cadeia de posteriores conhece a migration: sucessoras-da-99 e as provas da 1227/1232 a desfazem antes", () => {
  assert.ok(lerRepo("tests/banco/sucessoras-da-99.cjs").includes(`"${NOME}"`));
  for (const prova of [
    "tests/banco/numeros-do-painel-viva.cjs",
    "tests/banco/numeros-do-painel-portao-viva.cjs",
    "tests/banco/a-grade-do-crm-mede-a-recencia-viva.cjs",
    "tests/banco/a-grade-do-crm-mede-a-recencia-portao-viva.cjs",
    "tests/banco/portao-8e-aceita-sucessoras-viva.cjs",
  ])
    assert.ok(
      lerRepo(prova).includes("desfazerTaxaSemCanceladoNaTransacao"),
      `${prova} nao desfaz a 1691 antes`,
    );
  const helper = lerRepo(
    "tests/banco/a-taxa-de-devolucao-nao-conta-o-cancelado-posterior.cjs",
  );
  assert.ok(helper.includes(H.vigente) && helper.includes(H.novo));
});
