// @ts-nocheck
// A DEVOLUCAO EM DUAS PARTES FECHA O PEDIDO — prova offline do par 20261689000000 + rollback.
// O COMPORTAMENTO (por fora parcial + Mercado Pago cobrindo o total vira 'estornado', caso normal igual, teto M3, mutantes,
// corrida nas duas ordens, pre-voo, ACL, rollback, atomicidade e idempotencia) e' provado em
// tests/banco/a-devolucao-em-duas-partes-fecha-o-pedido-viva.cjs. Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo tem de ser o vigente (concluir_estorno da 20261270000000) mais SO as trocas declaradas; o corpo do rollback
// tem de ser o vigente BYTE A BYTE; atributos e ACL nao mudam (nenhum GRANT/REVOKE); o pre-voo vem antes da troca e a conferencia
// depois; sem BEGIN/COMMIT de nivel superior; concluir_estorno e' o UNICO ponto que soma valor_estornado em TODAS as lojas.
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
const VERSAO = "20261689000000";
const NOME = `${VERSAO}_a_devolucao_em_duas_partes_fecha_o_pedido.sql`;
const NOME_VIGENTE =
  "20261270000000_pagamento_adiantado_e_estorno_antes_da_confirmacao.sql";
const ler = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).replace(
    /\r\n/g,
    "\n",
  );
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const md5 = (s) => createHash("md5").update(s).digest("hex");

const H = {
  vigente: "1738457c2b95c5c3709beed42e656394",
  novo: "ff42082a1fafa3fbaa7cb618530f5c55",
};
const A = "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado";
const B = "242b-antes-a-devolucao-em-duas-partes-fecha-o-pedido-base-vigente";
const MARCA = "CREATE OR REPLACE FUNCTION public.concluir_estorno(";

/** A definicao (do CREATE ao `$$;`) e o corpo da ULTIMA definicao de concluir_estorno do texto. A 270 traz antes, num comentario,
 * o corpo anterior dela (o rollback embutido): o vivo e' o ultimo. */
function definicaoDe(sql) {
  const ini = sql.lastIndexOf(MARCA);
  assert.ok(ini >= 0, "sem definicao de concluir_estorno");
  const abre = sql.indexOf("AS $$", ini) + "AS $$".length;
  const fecha = sql.indexOf("$$;", abre);
  return { def: sql.slice(ini, fecha + 3), corpo: sql.slice(abre, fecha) };
}
const VIGENTE = definicaoDe(ler(NOME_VIGENTE));
const NOVA = definicaoDe(migration);

// As UNICAS trocas da 1689, na ordem do corpo. Aplicadas ao vigente, dao o corpo novo byte a byte.
const LEITURA_DO_POR_FORA = `
    -- O que JÁ saiu por fora deste pedido e está registrado (20261689000000): a
    -- saída dos 7 dias PARCIAL (linha com por_fora_liberado_em SEM a marca de
    -- substituída; registrar_estorno_manual_apos_espera, 20261241000000), a MESMA
    -- parcela que pedido__saldo_a_estornar desconta. Conta só para FECHAR o pedido:
    -- sem ela, o resto devolvido pelo Mercado Pago deixava o pedido 'pago' com saldo
    -- zero, "para conferir" para sempre. NÃO entra em valor_estornado (que segue só
    -- o que o MP confirmou) nem no teto M3 abaixo. A saída dos 7 dias trava TODAS
    -- as linhas do pedido antes de marcar, e esta conclusão já segura a sua linha
    -- (o UPDATE acima): as duas se enfileiram e esta leitura vê a marca gravada.
    SELECT COALESCE(sum(x.amount), 0)
      INTO v_por_fora
      FROM public.order_refunds x
      JOIN public.order_refund_prova pf ON pf.refund_id = x.id
     WHERE x.order_id = v_order_id
       AND pf.por_fora_liberado_em IS NOT NULL
       AND pf.substituida_por_manual_em IS NULL;
`;
const TROCAS = [
  [
    "    v_pedido record;\n",
    "    v_pedido record;\n    v_por_fora numeric(12,2);\n",
  ],
  [
    "     WHERE id = v_order_id\n     FOR UPDATE;\n",
    `     WHERE id = v_order_id\n     FOR UPDATE;\n${LEITURA_DO_POR_FORA}`,
  ],
  [
    "    -- apenas quando o acumulado alcanca o total — parcial mantem o que era\n",
    "    -- apenas quando o acumulado alcanca o total (somado ao por fora registrado,\n    -- v_por_fora, 20261689000000) — parcial mantem o que era\n",
  ],
  [
    "               WHEN valor_estornado + v_amount >= total THEN 'estornado'\n",
    "               WHEN valor_estornado + v_amount + v_por_fora >= total THEN 'estornado'\n",
  ],
  [
    "           paid_at = CASE WHEN valor_estornado + v_amount >= total\n",
    "           paid_at = CASE WHEN valor_estornado + v_amount + v_por_fora >= total\n",
  ],
];

Deno.test("1689: avaliarFase0 nao recusa o par migration+rollback", () => {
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

Deno.test("1689: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout", () => {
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

Deno.test("1689: os md5 conhecidos sao os dos corpos REAIS: o vigente (20261270000000) e o novo", () => {
  assert.equal(md5(VIGENTE.corpo), H.vigente);
  assert.equal(md5(NOVA.corpo), H.novo);
});

Deno.test("1689: o corpo novo e o vigente com SO as trocas declaradas (o por fora so na virada para estornado) e todo o resto igual", () => {
  let esperado = VIGENTE.def;
  for (const [de, para] of TROCAS) {
    assert.equal(
      esperado.split(de).length - 1,
      1,
      `troca sem alvo unico: ${de}`,
    );
    esperado = esperado.replace(de, para);
  }
  assert.equal(NOVA.def, esperado);
  // valor_estornado continua somando SO a linha do Mercado Pago, e o teto M3 nao ganhou o por fora.
  assert.ok(
    NOVA.corpo.includes("SET valor_estornado = valor_estornado + v_amount,"),
  );
  assert.ok(NOVA.corpo.includes("AND valor_estornado + v_amount <= total"));
  assert.equal(NOVA.corpo.split("v_por_fora").length - 1, 5);
});

Deno.test("1689: so aditiva: fora do corpo, nada de DROP, ALTER, GRANT, REVOKE nem escrita; pre-voo antes e conferencia depois", () => {
  const fora = removerRuido(migration.replace(NOVA.def, ""));
  assert.doesNotMatch(
    fora,
    /\b(DROP|ALTER|TRUNCATE|GRANT|REVOKE|INSERT INTO|DELETE FROM|UPDATE public|COMMENT ON)\b/i,
  );
  const codigo = migration
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  assert.equal(codigo.split("CREATE OR REPLACE FUNCTION").length - 1, 1);
  assert.ok(
    codigo.indexOf("$preflight_20261689$") <
      codigo.indexOf("CREATE OR REPLACE FUNCTION"),
  );
  assert.ok(
    codigo.indexOf("CREATE OR REPLACE FUNCTION") <
      codigo.indexOf("$conferencia_20261689$"),
  );
});

Deno.test("1689: o rollback devolve o corpo da 20261270000000 BYTE A BYTE, aceita (desta, vigente) e confere o vigente depois", () => {
  const doRollback = definicaoDe(rollback);
  assert.equal(doRollback.def, VIGENTE.def);
  assert.equal(md5(doRollback.corpo), H.vigente);
  assert.ok(
    rollback.includes(`v_hash NOT IN ('${H.novo}', '${H.vigente}')`),
    "o pre-voo do rollback aceita o corpo desta e o vigente (rodar duas vezes)",
  );
  assert.ok(
    rollback.includes(`IS DISTINCT FROM '${H.vigente}'`),
    "a conferencia do rollback exige o vigente",
  );
  assert.equal(
    removerRuido(rollback).split("CREATE OR REPLACE FUNCTION").length - 1,
    1,
  );
});

Deno.test("1689: o pre-voo cita (vigente, desta), recusa por conteudo, atributos, ACL e marca ausente", () => {
  assert.ok(migration.includes(`v_hash NOT IN ('${H.vigente}', '${H.novo}')`));
  assert.ok(migration.includes(`IS DISTINCT FROM '${H.novo}'`));
  for (const marca of [
    "B1_BASELINE_DIVERGENT: corpo vivo de concluir_estorno",
    "B1_BASELINE_DIVERGENT: atributos de concluir_estorno",
    "B1_BASELINE_DIVERGENT: ACL de concluir_estorno",
    "B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem",
    "B1_BASELINE_DIVERGENT: o dono de concluir_estorno nao le order_refund_prova",
    "'order_refund_prova.por_fora_liberado_em'",
    "'order_refund_prova.substituida_por_manual_em'",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1689: scripts/db-apply.cjs tem entrada NOVA, e cada marcador aparece o numero de vezes declarado no corpo novo", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.equal(entrada.length, 1);
  assert.equal(entrada[0].funcao, "concluir_estorno");
  for (const m of entrada[0].esperado)
    assert.equal(
      NOVA.corpo.split(m.texto).length - 1,
      m.vezes,
      `marcador: ${m.texto}`,
    );
});

Deno.test("1689: publicacao: lote de apply normal 242a/242b, rol fechado (5 linhas), cita os md5 certos, registrado nos workflows e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261689000000");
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
      removerRuido(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
    // So catalogo: nunca le pedido, estorno, devolucao nem a marca.
    assert.doesNotMatch(
      removerRuido(sql),
      /\bFROM\s+(public\.)?(marketplace_orders|devolucoes|order_refunds|order_refund_prova)\b/i,
    );
  }
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql] of [
    [A, a],
    [B, b],
  ]) {
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome);
    assert.equal(rol.length, 5, `${nome}: rol fechado de 5 linhas`);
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
    "tests/banco/a-devolucao-em-duas-partes-fecha-o-pedido-viva.cjs";
  assert.equal(
    rpc.split(prova).length - 1,
    1,
    "a prova tem UM passo no rpc-ci",
  );
  const textoDaProva = lerRepo(prova);
  for (const marca of [
    "MUTANTE_SEM_POR_FORA",
    "MUTANTE_CONTA_SUBSTITUIDA",
    "esperarTrava(e)",
    "gravar(c, () => c.query(ROLLBACK))",
  ])
    assert.ok(textoDaProva.includes(marca), `a prova viva perdeu ${marca}`);
});

Deno.test("1689: a 57a (a ficha da 270) aceita o corpo novo como sucessor e mostra o esperado dela", () => {
  const f57 = lerRepo(
    "scripts/publicacao/consultas/57a-conferir-pagamento-adiantado-e-estorno-aplicado.sql",
  );
  assert.ok(
    f57.includes(
      `CASE WHEN m IN ('${H.vigente}', '${H.novo}')\n                               THEN '${H.vigente}'`,
    ),
  );
  const f57b = lerRepo(
    "scripts/publicacao/consultas/57b-antes-pagamento-adiantado-e-estorno-base-vigente.sql",
  );
  assert.ok(
    !f57b.includes(H.novo),
    "a 57b (o ANTES) nunca aceita o corpo novo",
  );
});

Deno.test("1689: a cadeia de posteriores conhece a migration: o helper dela desfaz antes da 270, e a prova da 270 tambem", () => {
  const helper = lerRepo(
    "tests/banco/a-devolucao-em-duas-partes-fecha-o-pedido-posterior.cjs",
  );
  assert.ok(helper.includes(`"${NOME}"`));
  assert.ok(helper.includes(H.novo) && helper.includes(H.vigente));
  assert.ok(helper.includes("return false"), "repetir nao reaplica o rollback");
  const da270 = lerRepo("tests/banco/pagamento-adiantado-posterior.cjs");
  const chamada = da270.indexOf("desfazerDevolucaoEmDuasPartesNaTransacao(");
  assert.ok(chamada > 0, "o helper da 270 nao desfaz a 1689 antes");
  assert.ok(chamada < da270.indexOf("PAGAMENTO_ADIANTADO.noAr", chamada));
  const rpcViva = lerRepo("tests/banco/pagamentos-rpc-viva.cjs");
  const ini = rpcViva.indexOf("(P1/P2) rollback 270 executavel");
  const desfazer1689 = rpcViva.indexOf(
    "await desfazerDevolucaoEmDuasPartesNaTransacao(c);",
    ini,
  );
  assert.ok(desfazer1689 > ini, "a prova P1/P2 nao desfaz a 1689");
  assert.ok(
    desfazer1689 < rpcViva.indexOf("await c.query(desfazer);", ini),
    "a 1689 cai antes do rollback da 270",
  );
});

Deno.test("1689: o rollback da 20261241000000 APAGA order_refund_prova, que o corpo novo le: quem o roda desfaz a 1689 antes", () => {
  // O CI do PR #2322 (fcd51e8f1) caiu em 42P01 em contestacao-viva (y) e reembolso-da-devolucao-viva (AVISO e
  // CONCORRENCIA): o rollback da 241 apagou a tabela e a concluir_estorno da 1689 seguiu no ar.
  const rb241 = lerRepo(
    "supabase/migrations/rollback-manual-20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql",
  );
  assert.ok(rb241.includes("DROP TABLE IF EXISTS public.order_refund_prova;"));
  assert.ok(migration.includes("JOIN public.order_refund_prova pf"));
  const chamada = "desfazerDevolucaoEmDuasPartesNaTransacao(";
  const helper241 = lerRepo("tests/banco/reembolso-em-duvida-posterior.cjs");
  const iHelper = helper241.indexOf(chamada);
  assert.ok(iHelper > 0, "o helper da 241 nao desfaz a 1689");
  assert.ok(
    iHelper < helper241.indexOf("REEMBOLSO_EM_DUVIDA.noAr", iHelper),
    "a 1689 cai antes do rollback da 241",
  );
  const viva241 = lerRepo("tests/banco/reembolso-em-duvida-viva.cjs");
  const iRollback = viva241.indexOf(
    'await aplicar(ROLLBACK), null, "o rollback não aplicou"',
  );
  const iViva = viva241.lastIndexOf(chamada, iRollback);
  assert.ok(
    iViva > 0 && iViva < iRollback,
    "a prova da 241 nao desfaz a 1689 antes do rollback",
  );
});
