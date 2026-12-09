// OS NUMEROS DO CRM E DO PAINEL FECHAM COM A LISTA: prova offline do par 20261712000000 + rollback.
// Quatro funcoes de leitura, so CREATE OR REPLACE (nada de tabela, indice, GRANT, REVOKE ou DROP):
//   crm__pedidos_nao_pagos  a chave de quem nao tem conta sai SEM o 55 (wa_chave), como em crm__vendas;
//   get_admin_analytics_v2  o NOT EXISTS de crm__vendas (reembolso manual integral) no mes, no mes anterior e no total;
//   get_category_analytics  o mesmo NOT EXISTS no CTE `pedidos`;
//   crm_visao               'estornado' entra no NOT IN do pipeline ("Pedidos em aberto agora").
// O comportamento vivo (os numeros, os mutantes, o rollback e a reaplicacao) roda no Postgres efemero do CI em
// `tests/banco/os-numeros-do-crm-e-do-painel-fecham-com-a-lista-viva.cjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const NOME =
  "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql";
const ROLLBACK = `rollback-manual-${NOME}`;

type Fn = {
  chave: string;
  nome: string;
  sig: string;
  antes: string;
  hAntes: string;
  hDesta: string;
};
const FUNCOES: Fn[] = [
  {
    chave: "nao_pagos",
    nome: "crm__pedidos_nao_pagos",
    sig: "public.crm__pedidos_nao_pagos(timestamp with time zone)",
    antes: "20261183000000_o_crm_ve_todo_mundo.sql",
    hAntes: "cb48ff1b4cae231cf79a965f06578f82",
    hDesta: "858e73fe39aaf382c13b0816641c40ed",
  },
  {
    chave: "analytics",
    nome: "get_admin_analytics_v2",
    sig: "public.get_admin_analytics_v2(integer)",
    antes: "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql",
    hAntes: "9627425f2817d46914f5e74d1fdb0a4f",
    hDesta: "81e6e0845cef1b706a005a2296babc25",
  },
  {
    chave: "categoria",
    nome: "get_category_analytics",
    sig: "public.get_category_analytics(timestamp with time zone,timestamp with time zone)",
    antes: "20261706000000_analise_por_categoria_filtra_pedidos_antes.sql",
    hAntes: "5dc6dc21398fa35958d1e663e7acbcf7",
    hDesta: "4c0e86661d91df7a36d1c91c58eb96bd",
  },
  {
    chave: "visao",
    nome: "crm_visao",
    sig: "public.crm_visao(date,date)",
    antes:
      "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql",
    hAntes: "03f22ccab2125d9618948f3a7b0dff51",
    hDesta: "7aaafe7aa1ebbba4ae80e7af2c0cfb76",
  },
];

const RAIZ = new URL("../", import.meta.url);
const lerBruto = (rel: string) => Deno.readTextFileSync(new URL(rel, RAIZ));
const ler = (rel: string) => lerBruto(rel).replace(/\r/g, "");
const lerMig = (nome: string) => ler(`supabase/migrations/${nome}`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

function extrair(
  sql: string,
  nome: string,
): { cabecalho: string; corpo: string } {
  const marca = `CREATE OR REPLACE FUNCTION public.${nome}(`;
  const semComentarios = sql
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
  assert.equal(
    semComentarios.split(marca).length - 1,
    1,
    `deve existir exatamente uma definicao de ${nome}`,
  );
  const ini = sql.indexOf(`\n${marca}`) + 1;
  const asIdx = sql.indexOf("AS $$", ini);
  const corpoIni = asIdx + "AS $$".length;
  const corpoFim = sql.indexOf("$$;", corpoIni);
  assert.ok(
    ini > 0 && asIdx > ini && corpoFim > corpoIni,
    `${nome}: delimitadores`,
  );
  return {
    cabecalho: sql.slice(ini, asIdx),
    corpo: sql.slice(corpoIni, corpoFim),
  };
}
/** A ultima definicao de `nome` numa migration (a vigente na data dela): a unica, ou a do arquivo dado. */
function corpoDeAntes(f: Fn) {
  const sql = lerMig(f.antes);
  const marca = `CREATE OR REPLACE FUNCTION public.${f.nome}(`;
  const ini = sql.lastIndexOf(marca);
  assert.ok(ini >= 0, `${f.antes} nao define ${f.nome}`);
  const asIdx = sql.indexOf("AS $$", ini);
  const corpoIni = asIdx + "AS $$".length;
  return {
    cabecalho: sql.slice(ini, asIdx),
    corpo: sql.slice(corpoIni, sql.indexOf("$$;", corpoIni)),
  };
}

// ---- as trocas declaradas no cabecalho, escritas ao contrario (se sobrar o corpo de antes, mais nada mudou)
const NOT_EXISTS = (alias: string, ind: string) =>
  [
    "AND NOT EXISTS (",
    "  SELECT 1",
    "    FROM public.devolucoes d",
    `   WHERE d.order_id = ${alias}.id AND d.status = 'concluida' AND d.reembolso_manual`,
    "   GROUP BY d.order_id",
    "  HAVING sum(d.valor_reembolso) > 0",
    "     AND sum(d.valor_reembolso) + COALESCE((",
    "           SELECT sum(r.amount) FROM public.order_refunds r",
    `            WHERE r.order_id = ${alias}.id AND r.status = 'concluido'`,
    `         ), 0) >= ${alias}.total::numeric`,
    ")",
  ]
    .map((l, i) => (i === 0 ? l : ind + l))
    .join("\n");
const COMENT_DEV = (ind: string) =>
  [
    "-- 20261712000000: o pedido DEVOLVIDO a mao por inteiro (devolucao concluida com reembolso manual cobrindo o total) sai da conta, como em",
    "-- crm__vendas (20261412000000): o pedido segue entregue e pago, mas o dinheiro voltou. Mesmo NOT EXISTS, caractere a caractere.",
  ]
    .map((l) => ind + l)
    .join("\n");

function tirar(corpo: string, trecho: string, rotulo: string): string {
  assert.equal(
    corpo.split(trecho).length - 1,
    1,
    `${rotulo}: trecho aparece ${corpo.split(trecho).length - 1}x`,
  );
  return corpo.replace(trecho, () => "");
}
function reverter(chave: string, corpo: string): string {
  switch (chave) {
    case "nao_pagos": {
      const novo =
        "           -- 20261712000000: a chave do WhatsApp sem conta sai SEM o 55 (wa_chave), a mesma de crm__vendas (20261399990000):\n" +
        "           -- quem pagou com o numero sem DDI e deixou outro pedido sem pagar digitado com +55 e UMA pessoa, nao duas.\n" +
        "           -- `whatsapp` (o que se exibe e se cobra) continua o numero original do pedido.\n" +
        "           COALESCE(t.user_id::text, wp.user_id::text, wq.user_id::text,\n                    CASE WHEN t.wa_chave IS NOT NULL THEN 'wa:' || t.wa_chave END) AS chave_calc,";
      const velho =
        "           COALESCE(t.user_id::text, wp.user_id::text, wq.user_id::text,\n                    CASE WHEN t.wa IS NOT NULL THEN 'wa:' || t.wa END) AS chave_calc,";
      assert.equal(
        corpo.split(novo).length - 1,
        1,
        "nao_pagos: troca da chave",
      );
      return corpo.replace(novo, () => velho);
    }
    case "analytics": {
      // Tres blocos, cada um antes do `;` do SELECT: mes (com o comentario), mes anterior e total.
      const comComentario = `
${COMENT_DEV("    ")}
    ${NOT_EXISTS("marketplace_orders", "    ")};`;
      assert.equal(
        corpo.split(comComentario).length - 1,
        1,
        "analytics: bloco do mes",
      );
      const c = corpo.replace(comComentario, () => ";");
      const bloco = `
    ${NOT_EXISTS("marketplace_orders", "    ")};`;
      assert.equal(
        c.split(bloco).length - 1,
        2,
        "analytics: blocos do mes anterior e do total",
      );
      return c.split(bloco).join(";");
    }
    case "categoria":
      return tirar(
        corpo,
        `\n${COMENT_DEV("          ")}\n          ${NOT_EXISTS("o", "          ")}`,
        "categoria",
      );
    case "visao": {
      const novo =
        "                                     -- 20261712000000: 'estornado' tambem nao esta em aberto (pago e devolvido por inteiro sem cancelar o pedido); o Inicio\n" +
        "                                     -- (painel_inicio, 20261688000000) ja exclui os mesmos quatro.\n" +
        "                                     AND COALESCE(o.payment_status, '') NOT IN ('aguardando', 'expirado', 'recusado', 'estornado')\n";
      const velho =
        "                                     AND COALESCE(o.payment_status, '') NOT IN ('aguardando', 'expirado', 'recusado')\n";
      assert.equal(corpo.split(novo).length - 1, 1, "visao: troca do NOT IN");
      return corpo.replace(novo, () => velho);
    }
  }
  throw new Error(`chave desconhecida ${chave}`);
}

Deno.test("1712: fase 0 do db-prove-rollback aceita o par (sem BEGIN/COMMIT e sem CR)", () => {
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

Deno.test("1712: cada corpo novo e o de antes com SO a troca declarada; o rollback devolve o de antes byte a byte", () => {
  const mig = lerMig(NOME);
  const rb = lerMig(ROLLBACK);
  for (const f of FUNCOES) {
    const antes = corpoDeAntes(f);
    const nov = extrair(mig, f.nome);
    const volta = extrair(rb, f.nome);
    assert.equal(
      md5(antes.corpo),
      f.hAntes,
      `${f.nome}: hash do corpo de ${f.antes}`,
    );
    assert.equal(md5(nov.corpo), f.hDesta, `${f.nome}: hash do corpo novo`);
    assert.notEqual(nov.corpo, antes.corpo);
    // Assinatura, RETURNS, LANGUAGE, SECURITY DEFINER/STABLE e SET search_path identicos.
    assert.equal(
      nov.cabecalho,
      antes.cabecalho,
      `${f.nome}: cabecalho da funcao`,
    );
    assert.equal(volta.cabecalho, antes.cabecalho);
    // O rollback restaura o corpo de antes byte a byte.
    assert.equal(
      volta.corpo,
      antes.corpo,
      `${f.nome}: rollback != corpo de ${f.antes}`,
    );
    assert.equal(md5(volta.corpo), f.hAntes);
  }
});

Deno.test("1712: desfazer as trocas declaradas no corpo novo devolve o corpo de antes (nada mais mudou)", () => {
  const mig = lerMig(NOME);
  for (const f of FUNCOES) {
    const nov = extrair(mig, f.nome).corpo;
    const antes = corpoDeAntes(f).corpo;
    assert.equal(
      reverter(f.chave, nov),
      antes,
      `${f.nome}: reverter != corpo de antes`,
    );
  }
  // Controle negativo da propria verificacao: o corpo de antes nao tem as trocas para desfazer.
  for (const f of FUNCOES) {
    assert.throws(() => reverter(f.chave, corpoDeAntes(f).corpo), f.nome);
  }
});

Deno.test("1712: pre-voo (pares vigente/desta), conferencia, timeouts, sem DDL/GRANT/DML e rollback condicional", () => {
  const mig = lerMig(NOME);
  const rb = lerMig(ROLLBACK);
  for (const [rotulo, sql] of [
    ["migration", mig],
    ["rollback", rb],
  ] as const) {
    assert.ok(/^SET LOCAL lock_timeout = '5s';$/m.test(sql), rotulo);
    assert.ok(/^SET LOCAL statement_timeout = '30s';$/m.test(sql), rotulo);
    assert.ok(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"), rotulo);
    const semRuido = removerRuido(sql);
    for (const proibido of [
      /\bDROP\b/i,
      /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i,
      /\bCREATE\s+TABLE\b/i,
      /\bALTER\s+(?:TABLE|FUNCTION|POLICY)\b/i,
      /\bGRANT\b/i,
      /\bREVOKE\b/i,
      /\bINSERT\s+INTO\b/i,
      /\bUPDATE\s+public\./i,
      /\bDELETE\s+FROM\b/i,
      /\bTRUNCATE\b/i,
    ]) {
      assert.ok(!proibido.test(semRuido), `${rotulo}: proibido ${proibido}`);
    }
    assert.equal(
      (sql.match(/CREATE OR REPLACE FUNCTION public\./g) ?? []).length,
      4,
      `${rotulo}: quatro funcoes`,
    );
    assert.ok(sql.includes("B1_BASELINE_DIVERGENT"));
  }
  // Ordem na migration: pre-voo -> quatro CREATE OR REPLACE -> conferencia -> NOTIFY.
  const iPre = mig.indexOf("DO $preflight_20261712$");
  const iPrimeira = mig.indexOf("CREATE OR REPLACE FUNCTION public.");
  const iUltima = mig.lastIndexOf("CREATE OR REPLACE FUNCTION public.");
  const iConf = mig.indexOf("DO $conferencia_20261712$");
  assert.ok(
    iPre > 0 && iPre < iPrimeira && iUltima < iConf,
    "ordem na migration",
  );
  // Pares (assinatura, vigente, desta) no formato lido por tests/banco/sucessoras-da-99.cjs: exatamente 4.
  const re =
    /\('(public\.[a-z_0-9]+\([^)]*\))', '([0-9a-f]{32})', '([0-9a-f]{32})'\)/g;
  const pares = [...mig.matchAll(re)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(
    pares,
    FUNCOES.map((f) => [f.sig, f.hAntes, f.hDesta]),
    "o pre-voo cita os quatro pares (vigente, desta) na ordem",
  );
  // Rollback: pre-voo condicional (aceita o corpo desta e o de antes) -> quatro trocas -> conferencia.
  const iRbPre = rb.indexOf("DO $preflight_rb_20261712$");
  const iRbConf = rb.indexOf("DO $conferencia_rb_20261712$");
  assert.ok(
    iRbPre > 0 &&
      iRbPre < rb.indexOf("CREATE OR REPLACE FUNCTION public.") &&
      rb.lastIndexOf("CREATE OR REPLACE FUNCTION public.") < iRbConf,
  );
  const paresRb = [...rb.matchAll(re)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(
    paresRb,
    FUNCOES.map((f) => [f.sig, f.hAntes, f.hDesta]),
    "rollback: o pre-voo aceita os dois corpos (mesma ordem da migration: vigente, desta) e a conferencia entrega o de antes",
  );
  // Cabecalho: dados existentes, idempotencia, fora do escopo e a ficha.
  for (const trecho of [
    "DADOS EXISTENTES",
    "IDEMPOTENCIA E TRANSACAO",
    "FORA DO ESCOPO",
    "FICHA DE VERIFICACAO",
    "ROLLBACK",
  ]) {
    assert.ok(mig.includes(trecho), `cabecalho sem ${trecho}`);
  }
  for (const f of FUNCOES) {
    assert.ok(
      mig.includes(`${f.hAntes}  depois ${f.hDesta}`),
      `cabecalho: md5 de ${f.nome}`,
    );
  }
});

Deno.test("1712: a lista de sucessoras da 99 conhece a migration (conferirLista) e a cadeia de hashes fecha", () => {
  const {
    conferirLista,
    SUCESSORAS_DA_99,
  } = require("./banco/sucessoras-da-99.cjs");
  conferirLista();
  type Entrada = {
    nome: string;
    assinatura: string;
    hashVigente: string;
    hashDesta: string;
    rollback: string;
  };
  const minhas = (SUCESSORAS_DA_99 as Entrada[]).filter((s) => s.nome === NOME);
  assert.deepEqual(
    minhas.map((s) => [s.assinatura, s.hashVigente, s.hashDesta, s.rollback]),
    FUNCOES.map((f) => [f.sig, f.hAntes, f.hDesta, ROLLBACK]),
  );
  // Cadeia: para cada funcao que ja tinha sucessora, o `hashVigente` desta e o `hashDesta` da anterior mais nova.
  for (const f of FUNCOES) {
    const anteriores = (SUCESSORAS_DA_99 as Entrada[]).filter(
      (s) => s.assinatura === f.sig && s.nome !== NOME,
    );
    if (anteriores.length === 0) continue; // crm__pedidos_nao_pagos nao e das 42: sem antecessora na lista
    assert.equal(
      anteriores[anteriores.length - 1].hashDesta,
      f.hAntes,
      `${f.nome}: cadeia 99 -> ... -> 1712`,
    );
  }
  // E a mais nova da lista (a de cima do rollback em ordem inversa).
  assert.equal(
    (SUCESSORAS_DA_99 as Entrada[]).slice(-4).every((s) => s.nome === NOME),
    true,
    "a 1712 e a ultima da lista",
  );
});
