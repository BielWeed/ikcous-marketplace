// @ts-nocheck
// O LUCRO TIRA O DINHEIRO DO PEDIDO CANCELADO — prova offline do par 20261690000000 + rollback.
// O COMPORTAMENTO (a deducao "Pedidos cancelados" no dia do cancelamento, o que saiu antes descontado, a saida posterior fora de
// "Estornos e devolucoes", a invariante do periodo inteiro, Inicio == Resultado, pre-voo, ACL, rollback, atomicidade e idempotencia)
// e' provado em tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs. Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo tem de ser o vigente (fin_dre da 20261683000000) mais SO as trocas declaradas; o corpo do rollback tem de ser o
// vigente BYTE A BYTE; atributos e ACL nao mudam (nenhum GRANT/REVOKE); o pre-voo vem antes da troca e a conferencia depois; sem
// BEGIN/COMMIT de nivel superior; fin_dre alimenta o Resultado do Financeiro e o lucro do Inicio de TODAS as lojas.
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
const VERSAO = "20261690000000";
const NOME = `${VERSAO}_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql`;
const NOME_VIGENTE =
  "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql";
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
/** Espaco normalizado, COM os literais (removerRuido os apaga). */
const plano = (s) => s.replace(/\s+/g, " ");

const H = {
  vigente: "d450c4da8b767f39d5204f6dfe9e8345",
  novo: "66302bf72340d1b309b70bc35400cbc3",
};
const A = "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado";
const B = "243b-antes-o-lucro-tira-o-dinheiro-do-pedido-cancelado-base-vigente";

/** O corpo (entre as aspas de dolar) do UM `CREATE OR REPLACE FUNCTION public.<nome>(` do arquivo. */
function corpoDe(sql, nome) {
  const marca = `CREATE OR REPLACE FUNCTION public.${nome}(`;
  assert.equal(sql.split(marca).length - 1, 1, `uma definicao de ${nome}`);
  const ini = sql.indexOf(marca);
  const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini));
  const abre = ini + m.index + m[0].length;
  return sql.slice(abre, sql.indexOf(m[1], abre));
}
const VIGENTE = corpoDe(ler(NOME_VIGENTE), "fin_dre");
const NOVO = corpoDe(migration, "fin_dre");

Deno.test("1690: avaliarFase0 nao recusa o par migration+rollback", () => {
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

Deno.test("1690: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout", () => {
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

Deno.test("1690: os md5 conhecidos sao os dos corpos REAIS: o vigente (20261683000000) e o novo", () => {
  assert.equal(md5(VIGENTE), H.vigente);
  assert.equal(md5(NOVO), H.novo);
});

Deno.test("1690: o corpo novo e o vigente com SO as trocas declaradas (cancelados, cancelamentos, a exclusao da saida posterior, a chave e a linha nova) e todo o resto igual", () => {
  // Desfazendo cada troca, o texto volta a ser o vigente, byte a byte.
  let voltando = NOVO;
  const tira = (de, para) => {
    assert.equal(
      voltando.split(de).length - 1,
      1,
      `trecho unico: ${de.slice(0, 70)}`,
    );
    voltando = voltando.replace(de, () => para);
  };
  tira(
    "  -- 20261690000000: o dinheiro do pedido pago e depois cancelado (UMA deducao por pedido, no dia do cancelamento).\n  v_cancelamentos numeric;\n",
    "",
  );
  tira(
    "  WITH todos AS (\n    SELECT * FROM public.fin__movimentos(NULL, NULL)\n  ), mov AS (\n    SELECT * FROM todos m\n",
    "  WITH mov AS (\n    SELECT * FROM public.fin__movimentos(NULL, NULL) m\n",
  );
  // Os dois CTEs novos, inteiros: de `), cancelados AS (` ate o fim de `cancelamentos`.
  const ini = voltando.indexOf("  ), cancelados AS (\n");
  const fimMarca = "     WHERE c.dia BETWEEN p_inicio AND p_fim\n";
  const fim = voltando.indexOf(fimMarca, ini);
  assert.ok(ini > 0 && fim > ini, "os CTEs cancelados e cancelamentos");
  assert.equal(voltando.split("  ), cancelados AS (\n").length - 1, 1);
  voltando = voltando.slice(0, ini) + voltando.slice(fim + fimMarca.length);
  tira(
    "    (SELECT COALESCE(sum(m.valor), 0) FROM mov m\n" +
      "      WHERE m.origem IN ('estorno', 'estorno_externo', 'devolucao')\n" +
      "        -- 20261690000000: a saida do pedido cancelado no dia do cancelamento ou depois ja esta na deducao do cancelamento.\n" +
      "        AND NOT EXISTS (SELECT 1 FROM cancelados c WHERE c.id = m.pedido_id AND m.data_competencia >= c.dia)),\n" +
      "    (SELECT COALESCE(sum(valor), 0) FROM cancelamentos),\n",
    "    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem IN ('estorno', 'estorno_externo', 'devolucao')),\n",
  );
  tira(
    "INTO v_online, v_balcao, v_ded_derivadas, v_cancelamentos, v_outras_receitas,",
    "INTO v_online, v_balcao, v_ded_derivadas, v_outras_receitas,",
  );
  tira(
    "v_deducoes := v_ded_derivadas + v_cancelamentos + v_ded_manuais;",
    "v_deducoes := v_ded_derivadas + v_ded_manuais;",
  );
  tira("    'cancelamentos', v_cancelamentos,\n", "");
  tira("ORDER BY (l ->> 'ordem')::numeric)", "ORDER BY (l ->> 'ordem')::int)");
  tira(
    "         UNION ALL SELECT jsonb_build_object('grupo', 'deducao', 'categoria', 'Pedidos cancelados', 'valor', v_cancelamentos, 'ordem', 2.5)\n          WHERE v_cancelamentos > 0\n",
    "",
  );
  assert.equal(voltando, VIGENTE);
});

Deno.test("1690: a regra do cancelado: o mesmo balde de pagamento do Financeiro, o dia e' o MAIOR dos tres, enviado sem retorno fica fora, o corpo nao escreve", () => {
  const c = plano(NOVO);
  assert.ok(
    c.includes(
      "WHERE o.status = 'cancelled' AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado') AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL AND NOT (COALESCE(o.cancelled_after_shipping, false) AND o.returned_to_seller_at IS NULL)",
    ),
  );
  assert.match(
    c,
    /GREATEST\(public\.fin__dia\(COALESCE\(o\.pagamento_recebido_em, o\.paid_at\)\), COALESCE\(\(SELECT public\.fin__dia\(max\(h\.created_at\)\) FROM public\.marketplace_order_history h WHERE h\.order_id = o\.id AND h\.new_status = 'cancelled' AND h\.old_status IS DISTINCT FROM 'cancelled'\), public\.fin__dia\(COALESCE\(o\.pagamento_recebido_em, o\.paid_at\)\)\), CASE WHEN COALESCE\(o\.cancelled_after_shipping, false\) THEN public\.fin__dia\(o\.returned_to_seller_at\) END\) AS dia/,
  );
  // Socio 30/11: vale o ULTIMO cancelamento (entrada em cancelled), nunca o primeiro; e o custo que nao segue esse dia fica escrito.
  assert.doesNotMatch(limpo(NOVO), /min\(h\.created_at\)/);
  assert.ok(
    plano(NOVO).includes(
      "O CUSTO nao segue este dia: o credito do estoque que voltou fica no stock_returned_at, -- gravado UMA vez no primeiro cancelamento (20261198000000); so o dinheiro usa o ultimo.",
    ),
  );
  assert.ok(
    plano(migration).includes("'marketplace_order_history.old_status'"),
    "o pre-voo exige a coluna old_status que o corpo le",
  );
  // O que ja saiu ANTES do dia desconta do cancelamento; o que sai no dia ou depois sai de "Estornos e devolucoes" (a mesma fronteira).
  assert.ok(c.includes("AND t.data_competencia < c.dia), 0)) AS valor"));
  assert.ok(c.includes("AND m.data_competencia >= c.dia)"));
  assert.ok(c.includes("SELECT GREATEST(0, c.total - COALESCE("));
  // O CMV nao muda: nenhuma CTE de custo cita cancelados/cancelamentos.
  const ctesDeCusto = NOVO.slice(NOVO.indexOf("  ), vendas_cmv AS (")).split(
    "\n  SELECT\n",
  )[0];
  assert.ok(ctesDeCusto.length > 200, "as CTEs de custo");
  assert.doesNotMatch(
    limpo(ctesDeCusto),
    /\b(cancelados|cancelamentos|v_cancelamentos)\b/,
  );
  assert.doesNotMatch(
    limpo(NOVO),
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE)\b/i,
  );
});

Deno.test("1690: so aditiva: sem DROP, ALTER, GRANT, REVOKE nem escrita fora do CREATE OR REPLACE e dos DO de pre-voo e conferencia", () => {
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
    codigo.indexOf("$preflight_20261690$") <
      codigo.indexOf("CREATE OR REPLACE FUNCTION"),
  );
  assert.ok(
    codigo.indexOf("CREATE OR REPLACE FUNCTION") <
      codigo.indexOf("$conferencia_20261690$"),
  );
});

Deno.test("1690: o rollback devolve o corpo da 20261683000000 BYTE A BYTE, exige o corpo desta e confere o vigente depois", () => {
  assert.equal(corpoDe(rollback, "fin_dre"), VIGENTE);
  assert.equal(md5(corpoDe(rollback, "fin_dre")), H.vigente);
  assert.ok(
    rollback.includes(`IS DISTINCT FROM '${H.novo}'`),
    "o pre-voo do rollback exige o corpo novo",
  );
  assert.ok(
    rollback.includes(`IS DISTINCT FROM '${H.vigente}'`),
    "a conferencia do rollback exige o vigente",
  );
  // O CREATE OR REPLACE do rollback e' o MESMO texto da migration anterior (cabecalho incluso).
  const marca = "CREATE OR REPLACE FUNCTION public.fin_dre(";
  const doVigente = ler(NOME_VIGENTE);
  const fim = "\n$$;\n";
  const ini = doVigente.indexOf(marca);
  const funcao = doVigente.slice(ini, doVigente.indexOf(fim, ini) + fim.length);
  assert.ok(
    rollback.includes(funcao),
    "o rollback nao carrega a funcao da 20261683000000 inteira",
  );
});

Deno.test("1690: o pre-voo cita (vigente, desta), recusa por conteudo, atributos, ACL e coluna ausente", () => {
  assert.ok(
    migration.includes(
      `('public.fin_dre(date,date)', '${H.vigente}', '${H.novo}')`,
    ),
  );
  for (const marca of [
    "B1_BASELINE_DIVERGENT: corpo vivo de fin_dre",
    "B1_BASELINE_DIVERGENT: atributos de fin_dre",
    "B1_BASELINE_DIVERGENT: ACL de fin_dre",
    "B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem",
    "'marketplace_order_history.new_status'",
    "'marketplace_orders.returned_to_seller_at'",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1690: scripts/db-apply.cjs tem entrada NOVA, e cada marcador aparece o numero de vezes declarado no corpo novo", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.equal(entrada.length, 1);
  assert.equal(entrada[0].funcao, "fin_dre");
  for (const m of entrada[0].esperado)
    assert.equal(
      NOVO.split(m.texto).length - 1,
      m.vezes,
      `marcador: ${m.texto}`,
    );
});

Deno.test("1690: publicacao: lote de apply normal 243a/243b, rol fechado (5 e 7 linhas), cita os md5 certos, registrado nos workflows e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261690000000");
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  // A 20261689000000 e' do LOTE-782 (outro PR, juntado no mesmo trem-259): ela tem o lote proprio (242a) e
  // nenhum lote mistura a 1689 com a 1690 ou a 1691.
  assert.ok(
    !canais.provasDeObjetos.some(
      (p) =>
        p.versoes.includes("20261689000000") &&
        (p.versoes.includes(VERSAO) || p.versoes.includes("20261691000000")),
    ),
  );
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
  // A 243a so le catalogo; a 243b le DUAS contagens agregadas (nunca devolve linha de pedido) e nao chama fin_dre.
  assert.doesNotMatch(
    limpo(a),
    /\bFROM\s+(public\.)?(marketplace_orders|marketplace_order_history|devolucoes|order_refunds)\b/i,
  );
  assert.doesNotMatch(limpo(b), /\bpublic\.fin_dre\s*\(/);
  assert.match(
    plano(b),
    /SELECT count\(\*\) AS pedidos, count\(DISTINCT date_trunc\('month', dia\)\) AS meses FROM cancelados/,
  );
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql, n] of [
    [A, a, 5],
    [B, b, 7],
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
  const rpc = lerRepo(".github/workflows/rpc-ci.yml");
  const prova =
    "tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs";
  assert.equal(
    rpc.split(prova).length - 1,
    1,
    "a prova tem UM passo no rpc-ci",
  );
  assert.ok(
    lerRepo(prova).includes("await rodarMutantes(cliente, nomesDosMutantes)"),
    "a rodada padrao da prova nao roda os mutantes",
  );
});

Deno.test("1690: as fichas vizinhas que leem fin_dre aceitam o corpo novo (fora de comentario); a da 1683 de ANTES nao", () => {
  for (const ficha of [
    "8e-conferir-92-a-202-aplicado",
    "45a-conferir-custo-do-dia-aplicado",
    "87a-conferir-resultado-mostra-tarifa-juro-e-quebra-como-despesa-aplicado",
    "122a-conferir-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-aplicado",
    "161a-conferir-o-custo-do-cancelamento-fica-no-mes-da-volta-aplicado",
    "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
    "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado",
  ])
    assert.ok(
      lerRepo(`scripts/publicacao/consultas/${ficha}.sql`)
        .split("\n")
        .filter((l) => !l.trim().startsWith("--"))
        .some((l) => l.includes(`'${H.novo}'`)),
      `${ficha} nao aceita o corpo da 1690 (fora de comentario)`,
    );
  assert.ok(
    !lerRepo(
      "scripts/publicacao/consultas/236b-antes-a-troca-baixa-do-estoque-a-peca-entregue-base-vigente.sql",
    ).includes(H.novo),
  );
});

Deno.test("1690: a cadeia de posteriores conhece a migration: sucessoras-da-99, o helper da 1683 a desfaz antes, a prova da 1683 tambem", () => {
  const suc = lerRepo("tests/banco/sucessoras-da-99.cjs");
  assert.ok(suc.includes(`"${NOME}"`));
  const helper1683 = lerRepo(
    "tests/banco/a-troca-baixa-a-peca-entregue-posterior.cjs",
  );
  assert.ok(
    helper1683.indexOf(
      "o-lucro-tira-o-dinheiro-do-pedido-cancelado-posterior.cjs",
    ) >= 0 &&
      helper1683.indexOf("desfazerLucroTiraOCanceladoNaTransacao") <
        helper1683.lastIndexOf("rollback-manual-"),
    "o helper da 1683 desfaz a 1690 ANTES de desfazer a 1683",
  );
  assert.ok(
    lerRepo("tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs").includes(
      "desfazerLucroTiraOCanceladoNaTransacao",
    ),
  );
  const helper = lerRepo(
    "tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-posterior.cjs",
  );
  assert.ok(helper.includes(H.vigente) && helper.includes(H.novo));
});
