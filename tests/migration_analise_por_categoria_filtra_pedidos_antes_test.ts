// ANALISE POR CATEGORIA FILTRA PEDIDOS ANTES: prova offline do par 20261706000000 + rollback.
// A otimizacao move o CTE `pedidos` para ANTES de `itens` e faz `itens` ler
// `FROM pedidos pe JOIN public.marketplace_order_items oi ON oi.order_id = pe.id`,
// evitando varrer 100% de `marketplace_order_items` fora do periodo em bancos grandes (15k-50k pedidos)
// sem alterar assinatura, atributos, ACL, guardas de admin nem um centavo da invariante do maior resto.
// O comportamento vivo e os mutantes rodam no Postgres efemero do CI em
// `tests/banco/analise-por-categoria-periodo-e-subtotal-zero-viva.cjs`,
// `tests/banco/analise-por-categoria-so-conta-pedido-pago-viva.cjs` e
// `tests/banco/analise-por-categoria-filtra-pedidos-antes-portao-viva.cjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");
const {
  contarStatements,
  listarConsultas,
  ROL_FECHADO_POR_CONSULTA,
  veredictoDaConsulta,
} = require("../scripts/publicacao/conferir-banco.cjs");

const NOME = "20261706000000_analise_por_categoria_filtra_pedidos_antes.sql";
const ROLLBACK = `rollback-manual-${NOME}`;
const ANTERIOR =
  "20261620000000_a_soma_das_categorias_fecha_com_o_faturamento_no_centavo.sql";
const A258 =
  "258a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado";
const B258 = "258b-antes-analise-por-categoria-filtra-pedidos-antes";
const SIG =
  "public.get_category_analytics(timestamp with time zone,timestamp with time zone)";
const H_ANTES = "a332d6b7c4ab58425c60343883d873d6";
const H_DESTA = "5dc6dc21398fa35958d1e663e7acbcf7";
const MARCA = "CREATE OR REPLACE FUNCTION public.get_category_analytics(";

const RAIZ = new URL("../", import.meta.url);
const lerBruto = (rel: string) => Deno.readTextFileSync(new URL(rel, RAIZ));
const ler = (rel: string) => lerBruto(rel).replace(/\r/g, "");
const lerMig = (nome: string) => ler(`supabase/migrations/${nome}`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

function extrairFuncao(sql: string): { cabecalho: string; corpo: string } {
  const semComentariosDeCabecalho = sql
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
  assert.equal(
    semComentariosDeCabecalho.split(MARCA).length - 1,
    1,
    "deve existir exatamente uma definicao de get_category_analytics",
  );
  const idx = sql.indexOf(`\n${MARCA}`);
  assert.ok(idx >= 0, "definicao de get_category_analytics ausente");
  const inicio = idx + 1;
  const asIdx = sql.indexOf("AS $$", inicio);
  assert.ok(asIdx > inicio, "delimitador AS $$ ausente");
  const corpoInicio = asIdx + "AS $$".length;
  const corpoFim = sql.indexOf("$$;", corpoInicio);
  assert.ok(corpoFim > corpoInicio, "fechamento $$; ausente");
  return {
    cabecalho: sql.slice(inicio, asIdx),
    corpo: sql.slice(corpoInicio, corpoFim),
  };
}

/**
 * Inverte a unica mudanca estrutural da 20261706000000: move `pedidos` de volta
 * para depois de `fatia` e devolve `FROM public.marketplace_order_items oi` em `itens`.
 * Se sobrar o corpo da 20261620000000 byte a byte, fica provado que nenhuma formula,
 * parentese, cast, guarda ou criterio de pagamento mudou.
 */
function reverterOtimizacaoNoTexto(corpoNovo: string): string {
  const iWith = corpoNovo.indexOf("    WITH pedidos AS (");
  const iItens = corpoNovo.indexOf("    itens AS (");
  const iFatia = corpoNovo.indexOf("    fatia AS (");
  const iExato = corpoNovo.indexOf("    exato AS (");
  assert.ok(
    iWith > 0 && iWith < iItens && iItens < iFatia && iFatia < iExato,
    "ordem dos CTEs fora do esperado: pedidos -> itens -> fatia -> exato",
  );
  const head = corpoNovo.slice(0, iWith);
  const blocoPedidos = corpoNovo.slice(iWith + "    WITH ".length, iItens);
  const blocoItens = corpoNovo.slice(iItens, iFatia);
  const blocoFatia = corpoNovo.slice(iFatia, iExato);
  const tail = corpoNovo.slice(iExato);
  const joinNovo =
    "        FROM pedidos pe\n        JOIN public.marketplace_order_items oi ON oi.order_id = pe.id\n";
  assert.equal(
    blocoItens.split(joinNovo).length - 1,
    1,
    "itens precisa juntar com pedidos pe antes de ler marketplace_order_items",
  );
  const blocoItensAntigo = blocoItens.replace(
    joinNovo,
    "        FROM public.marketplace_order_items oi\n",
  );
  return `${head}    WITH ${blocoItensAntigo.slice(4)}${blocoFatia}    ${blocoPedidos}${tail}`;
}

Deno.test("1706: fase 0 do db-prove-rollback aceita o par (sem BEGIN/COMMIT e sem CR)", () => {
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

Deno.test("1706: a 20261620000000 e a antecessora imediata; a 1706 so move pedidos antes de itens e o rollback restaura a 1620 byte a byte", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const definem = [...Deno.readDirSync(dir)]
    .map((e) => e.name)
    .filter((n) => /^\d{14}_.*\.sql$/.test(n))
    .filter((n) => lerMig(n).includes(MARCA))
    .sort();
  // Antecessora imediata da 1706 = a 1620. A 1706 deixou de ser a ultima: a 20261712000000 (os numeros do CRM e do painel) a sucede
  // (so as posteriores a ela entram depois; o que vem antes continua [..., 1620, 1706]).
  const iNome = definem.indexOf(NOME);
  assert.deepEqual(definem.slice(iNome - 1, iNome + 1), [ANTERIOR, NOME]);
  assert.deepEqual(definem.slice(iNome + 1), [
    "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql",
  ]);

  const ant = extrairFuncao(lerMig(ANTERIOR));
  const nov = extrairFuncao(lerMig(NOME));
  const rb = extrairFuncao(lerMig(ROLLBACK));

  assert.equal(md5(ant.corpo), H_ANTES, "hash da 1620");
  assert.equal(md5(nov.corpo), H_DESTA, "hash da 1706");
  assert.notEqual(nov.corpo, ant.corpo);

  // Assinatura, RETURNS TABLE, LANGUAGE, SECURITY DEFINER e SET search_path identicos.
  assert.equal(nov.cabecalho, ant.cabecalho);
  assert.equal(rb.cabecalho, ant.cabecalho);

  // Rollback restaura o corpo da 1620 byte a byte.
  assert.equal(rb.corpo, ant.corpo);
  assert.equal(md5(rb.corpo), H_ANTES);

  // A unica diferenca no corpo e a ordem pedidos -> itens + JOIN pedidos pe.
  assert.equal(reverterOtimizacaoNoTexto(nov.corpo), ant.corpo);

  // Controle negativo da propria verificacao: o corpo antigo da 1620 nao satisfaz a otimizacao.
  assert.throws(() => reverterOtimizacaoNoTexto(ant.corpo));
});

Deno.test("1706: preserva literalmente TODAS as 10 ancoras dos testes mutantes vivos (incluindo os 10 espacos do filtro de pagamento)", () => {
  const { corpo } = extrairFuncao(lerMig(NOME));

  // Le os proprios arquivos vivos para travar que nenhuma ancora divergiu.
  const vivoPeriodo = ler(
    "tests/banco/analise-por-categoria-periodo-e-subtotal-zero-viva.cjs",
  );
  const vivoPago = ler(
    "tests/banco/analise-por-categoria-so-conta-pedido-pago-viva.cjs",
  );

  const ancoras = [
    "o.created_at >= start_date",
    "o.created_at <= end_date",
    "NULLIF(f.subtotal_pedido, 0)",
    "          AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))",
    "PARTITION BY i.order_id)",
    "SUM(p.total * f.subtotal_categoria\n                / NULLIF(f.subtotal_pedido, 0)) AS valor_exato,",
    "ROUND(r.valor_total / r.num_pedidos, 2) AS ticket_medio",
    "CASE WHEN c.fila_do_resto <= c.faltam THEN 1 ELSE 0 END",
    "ORDER BY e.valor_exato * 100 - FLOOR(e.valor_exato * 100) DESC NULLS LAST,",
    "ROUND((c.piso + CASE WHEN c.fila_do_resto <= c.faltam THEN 1 ELSE 0 END) / 100, 2)",
  ];

  // Confirma que os testes vivos realmente citam as ancoras que estamos travando.
  for (const a of ancoras.slice(0, 3)) {
    assert.ok(vivoPeriodo.includes(a), `vivoPeriodo deixou de citar ${a}`);
  }
  assert.ok(vivoPago.includes(ancoras[3]), "vivoPago deixou de citar GUARDA");

  for (const ancora of ancoras) {
    assert.equal(
      corpo.split(ancora).length - 1,
      1,
      `ancora precisa casar exatamente 1x no corpo novo: ${JSON.stringify(ancora)}`,
    );
  }
});

Deno.test("1706: pre-voo, pos-voo, timeouts locais, sem DDL/DML/GRANT/REVOKE/INDEX e rollback condicional", () => {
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
      /\bCREATE\s+INDEX\b/i,
      /\bCREATE\s+UNIQUE\s+INDEX\b/i,
      /\bCREATE\s+TABLE\b/i,
      /\bALTER\s+(?:TABLE|FUNCTION)\b/i,
      /\bGRANT\b/i,
      /\bREVOKE\b/i,
      /\bINSERT\s+INTO\b/i,
      /\bUPDATE\s+public\./i,
      /\bDELETE\s+FROM\b/i,
      /\bTRUNCATE\b/i,
    ]) {
      assert.ok(!proibido.test(semRuido), `${rotulo}: proibido ${proibido}`);
    }
  }

  // Ordem na migration: pre-voo -> CREATE OR REPLACE -> pos-voo -> NOTIFY.
  const iPre = mig.indexOf("DO $preflight_20261706000000$");
  const iCreate = mig.indexOf(MARCA);
  const iPos = mig.indexOf("DO $posvoo_20261706000000$");
  assert.ok(iPre > 0 && iPre < iCreate && iCreate < iPos, "ordem na migration");

  // Par no formato exigido por sucessoras-da-99.cjs (vigente, desta).
  assert.ok(
    mig.includes(`('${SIG}', '${H_ANTES}', '${H_DESTA}')`),
    "pre-voo deve citar o par (assinatura, hash_vigente, hash_desta)",
  );
  assert.ok(mig.includes("B1_BASELINE_DIVERGENT"));
  assert.ok(mig.includes("B2_POSTFLIGHT_FAILED"));
  assert.ok(mig.includes("ikcous.cat_analytics_1706"));

  // Ordem no rollback: pre-voo condicional -> CREATE OR REPLACE -> pos-voo -> NOTIFY.
  const iRbPre = rb.indexOf("DO $preflight_rb_20261706000000$");
  const iRbCreate = rb.indexOf(MARCA);
  const iRbPos = rb.indexOf("DO $posvoo_rb_20261706000000$");
  assert.ok(
    iRbPre > 0 && iRbPre < iRbCreate && iRbCreate < iRbPos,
    "ordem no rollback",
  );
  assert.ok(rb.includes(`'${H_DESTA}'`) && rb.includes(`'${H_ANTES}'`));
  assert.ok(rb.includes("B1_BASELINE_DIVERGENT"));
  assert.ok(rb.includes("B2_POSTFLIGHT_FAILED"));
  assert.ok(rb.includes("ikcous.cat_analytics_rb_1706"));

  // Cabecalho explica dados existentes e ausencia de indices.
  assert.ok(
    /Nenhuma linha/.test(mig),
    "cabecalho deve declarar dados existentes",
  );
  assert.ok(
    /20261707/.test(mig),
    "cabecalho deve declarar fora do escopo (indices)",
  );
});

Deno.test("1706: consultas 258a/258b (rol fechado de 4 linhas, so catalogo, LF puro) e sucessoras 8e/164a/198a", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const itensEsperados = [
    "controle: funcoes de public visiveis a este papel",
    "get_category_analytics: corpo exato (md5)",
    "get_category_analytics: assinatura e atributos conhecidos",
    "get_category_analytics: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
  ];
  const menu = ler(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = ler(".github/workflows/rpc-ci.yml");

  for (const consulta of [A258, B258]) {
    const bruto = lerBruto(`scripts/publicacao/consultas/${consulta}.sql`);
    assert.ok(!bruto.includes("\r"), `${consulta}: LF puro`);
    assert.ok(listarConsultas().includes(consulta), `falta ${consulta}`);
    assert.equal(contarStatements(bruto), 1, `${consulta}: 1 statement`);
    const semComentario = bruto
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
    const limpo = semComentario.replace(/'(?:[^']|'')*'/g, "''");
    assert.ok(/^\s*WITH\b/i.test(limpo), `${consulta}: comeca com WITH`);
    assert.ok(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
      `${consulta}: so leitura`,
    );
    assert.ok(
      !/marketplace_order|produtos/i.test(limpo),
      `${consulta}: so catalogo`,
    );
    assert.ok(menu.includes(`- ${consulta}\n`), `${consulta} no menu`);
    assert.equal(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
      `${consulta} nos dois blocos de paths do rpc-ci`,
    );
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.deepEqual(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itensEsperados,
    );
    const linhas = itensEsperados.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const vOk = veredictoDaConsulta({
      consulta,
      ref: "aaaaaaaaaaaaaaaaaaaa",
      linhas,
    });
    const vTrunc = veredictoDaConsulta({
      consulta,
      ref: "aaaaaaaaaaaaaaaaaaaa",
      linhas: linhas.slice(1),
    });
    assert.ok(vOk.includes("ok_false=0 ok_nao_booleano=0 rol=ok"), vOk);
    assert.ok(vTrunc.includes("rol=invalido"), vTrunc);
  }

  const sqlA = ler(`scripts/publicacao/consultas/${A258}.sql`)
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
  const sqlB = ler(`scripts/publicacao/consultas/${B258}.sql`)
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");

  assert.ok(sqlA.includes(`'${H_DESTA}'`), "258a exige hash novo");
  assert.ok(!sqlA.includes(`'${H_ANTES}'`), "258a recusa hash antigo da 1620");
  assert.ok(
    sqlB.includes(`fn.h IN ('${H_ANTES}', '${H_DESTA}')`),
    "258b aceita vigente da 1620 ou desta (idempotente)",
  );

  // Consultas ancestrais aceitam o corpo novo como sucessor.
  const sql8e = ler(
    "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
  );
  assert.ok(
    sql8e.includes(
      `('get_category_analytics', '${H_DESTA}', '20261706000000')`,
    ),
    "8e deve aceitar 20261706000000",
  );
  for (const ancestral of [
    "164a-conferir-o-relatorio-de-categorias-sem-produto-aplicado.sql",
    "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado.sql",
  ]) {
    const sqlAnc = ler(`scripts/publicacao/consultas/${ancestral}`);
    assert.ok(
      sqlAnc.includes(`'${H_DESTA}'`),
      `${ancestral} deve aceitar ${H_DESTA} como sucessora`,
    );
  }
});

Deno.test("1706: cadeia completa de sucessoras, db-apply, canais-de-backend, rpc-ci e nivel exigido", () => {
  const {
    conferirLista,
    SUCESSORAS_DA_99,
  } = require("./banco/sucessoras-da-99.cjs");
  conferirLista();
  const entrada = SUCESSORAS_DA_99.find(
    (s: { nome: string }) => s.nome === NOME,
  );
  assert.ok(entrada, "sucessoras-da-99 precisa listar a 1706");
  assert.equal(entrada.assinatura, SIG);
  assert.equal(entrada.hashVigente, H_ANTES);
  assert.equal(entrada.hashDesta, H_DESTA);
  assert.equal(entrada.rollback, ROLLBACK);

  // relatorio-de-categorias-posterior desfaz a 1706 ANTES da 1620 e da 1409.
  const posterior = ler("tests/banco/relatorio-de-categorias-posterior.cjs");
  assert.ok(posterior.includes(NOME));
  const iDesfaz1706 = posterior.indexOf("NOME_CATEGORIAS_FILTRA_PEDIDOS_ANTES");
  const iChamada1706 = posterior.indexOf(
    "desfazerSeNoAr(c, NOME_CATEGORIAS_FILTRA_PEDIDOS_ANTES)",
  );
  const iChamada1620 = posterior.indexOf(
    "desfazerSeNoAr(c, NOME_CATEGORIAS_NO_CENTAVO)",
  );
  assert.ok(
    iDesfaz1706 > 0 && iChamada1706 > 0 && iChamada1706 < iChamada1620,
    "relatorio-de-categorias-posterior deve desfazer a 1706 antes da 1620",
  );

  // portao-8e e estoque-do-painel conhecem a 1706.
  assert.ok(
    ler("tests/banco/portao-8e-aceita-sucessoras-viva.cjs").includes(
      "NOME_CATEGORIAS_FILTRA_PEDIDOS_ANTES",
    ),
  );
  assert.ok(
    ler("tests/banco/estoque-do-painel-portao-viva.cjs").includes(NOME),
  );

  // db-apply verifica os marcadores da 1706.
  const dbApply = ler("scripts/db-apply.cjs");
  assert.ok(dbApply.includes(`"${NOME}"`));
  assert.ok(
    dbApply.includes(
      "JOIN public.marketplace_order_items oi ON oi.order_id = pe.id",
    ),
  );

  // canais-de-backend registra o lote 258a/258b.
  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A258,
  );
  assert.equal(lotes.length, 1);
  assert.deepEqual(lotes[0].versoes, ["20261706000000"]);
  assert.equal(lotes[0].ausenciaConfirmadaPor, B258);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"]) {
    assert.ok(!(chave in lotes[0]), `${chave} nao se aplica ao lote 258a`);
  }

  // rpc-ci roda a prova viva do portao 258a/258b.
  const rpc = ler(".github/workflows/rpc-ci.yml");
  assert.ok(
    rpc.includes(
      "run: node tests/banco/rodar-isolado.cjs tests/banco/analise-por-categoria-filtra-pedidos-antes-portao-viva.cjs",
    ),
  );

  // Nivel exigido acompanha >= 20261706000000 nos dois arquivos.
  const nivelJson = JSON.parse(ler("src/hospedagem/nivel-exigido.json")).nivel;
  assert.ok(nivelJson >= 20261706000000, `nivelJson=${nivelJson}`);
  const mTs = /NIVEL_EXIGIDO = (\d{14});/.exec(
    ler("src/hospedagem/nivel-exigido.ts"),
  );
  assert.ok(mTs && Number(mTs[1]) >= 20261706000000, `nivelTs=${mTs?.[1]}`);
});

Deno.test("1706: a prova viva do portao popula SQL[A198] e SQL[A164] antes de consulta(), cobre B1_BASELINE_DIVERGENT e CRLF", () => {
  const viva = ler(
    "tests/banco/analise-por-categoria-filtra-pedidos-antes-portao-viva.cjs",
  );
  // criarBancada popula H.SQL somente com [a, b] (258a/258b): qualquer consulta
  // ancestral chamada via consulta(c, nome) precisa ter SQL[nome] carregado antes.
  assert.ok(
    /\bSQL,\s/.test(viva),
    "a prova viva precisa desestruturar SQL de H",
  );
  assert.ok(
    viva.includes("SQL[A198]") ||
      (viva.includes("[A198, A164]") && viva.includes("SQL[extra]")),
    "a prova viva precisa popular SQL[A198] e SQL[A164] em H.SQL",
  );
  assert.ok(
    viva.includes('"scripts",\n') || viva.includes('"consultas"'),
    "as consultas ancestrais devem ser lidas de scripts/publicacao/consultas/",
  );
  const idxCarga =
    viva.indexOf("SQL[A198]") >= 0
      ? viva.indexOf("SQL[A198]")
      : viva.indexOf("SQL[extra]");
  const idxUso198 = viva.indexOf("consulta(c, A198)");
  const idxUso164 = viva.indexOf("consulta(c, A164)");
  assert.ok(
    idxCarga > 0 && idxUso198 > idxCarga && idxUso164 > idxCarga,
    "SQL[A198] e SQL[A164] precisam ser carregados ANTES das chamadas consulta(c, A198/A164)",
  );

  // Casos negativos de pre-voo (MIGRATION e ROLLBACK_SQL) e reaplicacao com CRLF.
  assert.ok(
    viva.includes("B1_BASELINE_DIVERGENT"),
    "a prova viva deve exercitar a recusa B1_BASELINE_DIVERGENT",
  );
  assert.ok(
    /recusarSemEscrever\(\s*c,\s*MIGRATION,/.test(viva) &&
      /recusarSemEscrever\(\s*c,\s*ROLLBACK_SQL,/.test(viva),
    "a prova viva deve provar recusa B1_BASELINE_DIVERGENT na migration e no rollback sem escrever",
  );
  assert.ok(
    viva.includes('MIGRATION.replace(/\\r?\\n/g, "\\r\\n")') &&
      viva.includes('ROLLBACK_SQL.replace(/\\r?\\n/g, "\\r\\n")'),
    "a prova viva deve cobrir reaplicacao com CRLF na migration e no rollback",
  );
});
