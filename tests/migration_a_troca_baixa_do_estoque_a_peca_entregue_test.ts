// Prova de TEXTO da 20261683000000 (a troca baixa do estoque a peca entregue). O comportamento (guarda da compra, corrida sem 40P01,
// DRE e ranking, rollback com dado) e' da prova viva tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs, so no Postgres efemero do CI.
/* eslint-disable security/detect-object-injection -- o indice e' o nome fixo das funcoes desta migration, nunca entrada de rede. */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");

const NOME = "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql";
const A = "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado";
const B = "236b-antes-a-troca-baixa-do-estoque-a-peca-entregue-base-vigente";
const VIVA = "tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs";
const M1659 =
  "20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql";
const M1675 =
  "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql";
const M1678 = "20261678000000_o_lucro_desconta_as_saidas_distintas.sql";

// [funcao, antecessora, hash vigente, hash desta]
const FUNCOES = [
  [
    "admin_devolucao_concluir",
    M1659,
    "9ec7a021b965b7abdc77bc4b2b900c35",
    "e375104ef378c7271050b3626086215f",
  ],
  [
    "admin_devolucao_concluir_com_origem",
    M1675,
    "477abc9a5051c592e8ca5121881730ef",
    "c8be66ff367668773cfcf776bfb4593e",
  ],
  [
    "fin_dre",
    M1675,
    "a104bfab477480c3d2fd5bf94e70d550",
    "d450c4da8b767f39d5204f6dfe9e8345",
  ],
  [
    "get_admin_analytics_v2",
    M1678,
    "f15c05d4a4009eb7115e66880bfb97aa",
    "9627425f2817d46914f5e74d1fdb0a4f",
  ],
] as const;

const lerRepo = (rel: string) =>
  Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url)).replaceAll(
    "\r",
    "",
  );
const lerMig = (nome: string) => lerRepo(`supabase/migrations/${nome}`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** A definicao inteira (do CREATE ao delimitador final) e o corpo de uma funcao num arquivo. */
function definicao(sql: string, fn: string) {
  const marca = `CREATE OR REPLACE FUNCTION public.${fn}(`;
  const ini = sql.indexOf(marca);
  assert(ini >= 0, `${fn}: definicao ausente`);
  assertEquals(sql.indexOf(marca, ini + 1), -1, `${fn}: definicao repetida`);
  const m = /\nAS (\$[a-z_]*\$)\n/.exec(sql.slice(ini));
  assert(m, `${fn}: sem delimitador`);
  // o corpo (prosrc) comeca logo depois do delimitador, com a quebra de linha
  const abre = ini + m.index + `\nAS ${m[1]}`.length;
  const fecha = sql.indexOf(`\n${m[1]};`, abre);
  assert(fecha > abre, `${fn}: sem fim`);
  return {
    def: sql.slice(ini, fecha + m[1].length + 2),
    corpo: sql.slice(abre, fecha + 1),
  };
}

/** As linhas de `antes` aparecem, na mesma ordem, em `depois` (so acrescimo). */
function soAcrescenta(antes: string, depois: string) {
  const d = depois.split("\n");
  let j = 0;
  for (const linha of antes.split("\n")) {
    while (j < d.length && d[j] !== linha) j++;
    if (j >= d.length) return linha;
    j++;
  }
  return null;
}

Deno.test("1683: os corpos de partida sao os vigentes e o rollback devolve cada um byte a byte", () => {
  const mig = lerMig(NOME);
  const rb = lerMig(`rollback-manual-${NOME}`);
  for (const [fn, antecessora, vigente, desta] of FUNCOES) {
    const antes = definicao(lerMig(antecessora), fn);
    assertEquals(md5(antes.corpo), vigente, `${fn}: a antecessora mudou`);
    assertEquals(md5(definicao(mig, fn).corpo), desta, `${fn}: corpo desta`);
    assertEquals(
      definicao(rb, fn).def,
      antes.def,
      `${fn}: o rollback nao e a antecessora`,
    );
    for (const sql of [mig, rb]) {
      assertStringIncludes(sql, `'${vigente}'`);
      assertStringIncludes(sql, `'${desta}'`);
    }
  }
  assertEquals(
    avaliarFase0({ sqlMigration: mig, sqlRollback: rb, temRollback: true })
      .recusado,
    false,
  );
});

Deno.test("1683: so acrescenta, fora do bloco das travas da conclusao", () => {
  const mig = lerMig(NOME);
  const BLOCO =
    / {2}-- >>> ordem global das travas \(20261395200000\)[\s\S]*? {2}-- <<< ordem global das travas \(20261395200000\)\n/;
  for (const [fn, antecessora] of FUNCOES) {
    let antes = definicao(lerMig(antecessora), fn).corpo;
    let depois = definicao(mig, fn).corpo;
    if (fn === "admin_devolucao_concluir") {
      assert(BLOCO.test(antes) && BLOCO.test(depois), "o bloco das travas");
      antes = antes.replace(BLOCO, "");
      depois = depois
        .replace(BLOCO, "")
        .replace(
          "'fora_do_estoque', v_fora_do_estoque,\n",
          "'fora_do_estoque', v_fora_do_estoque\n",
        );
    }
    if (fn === "admin_devolucao_concluir_com_origem")
      depois = depois.replace("p_observacao, p_entregues);", "p_observacao);");
    if (fn === "get_admin_analytics_v2") {
      // a peca entregue entra pelo UNION e pelo custo proprio; o resto do corpo e' o da 1678
      depois = depois
        .replaceAll(
          "FROM (SELECT * FROM pecas UNION ALL SELECT * FROM entregues) pc",
          "FROM pecas pc",
        )
        .replaceAll(
          "LEFT JOIN public.marketplace_order_item_custo oic_venda ON oic_venda.item_id = pc.item_id",
          "LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = pc.item_id",
        )
        .replaceAll("AS dinheiro_dev,\n", "AS dinheiro_dev\n")
        .replaceAll(
          "               AND (dv.resolucao_final = 'troca' AND EXISTS (SELECT 1 FROM public.devolucao_itens_entregues de WHERE de.devolucao_id = dv.id)\n" +
            "                    OR dv.resolucao_final IN ('reembolso', 'vale'))\n",
          "               AND dv.resolucao_final IN ('reembolso', 'vale')\n",
        );
    }
    const sumiu = soAcrescenta(antes, depois);
    assertEquals(sumiu, null, `${fn}: linha sumiu: ${sumiu}`);
  }
});

Deno.test("1683: a conclusao exige a peca na troca, baixa com a guarda da compra e trava na ordem global", () => {
  const { def, corpo } = definicao(lerMig(NOME), "admin_devolucao_concluir");
  assertStringIncludes(def, "  p_entregues jsonb DEFAULT NULL\n)");
  assertStringIncludes(def, "SECURITY DEFINER\nSET search_path = ''\nAS $$");
  assertStringIncludes(
    corpo,
    "'Para concluir a troca, diga qual peça foi entregue. Se a tela não mostra esse campo, recarregue o app.'",
  );
  assertStringIncludes(corpo, "'Não há % unidade(s) de % no estoque.'");
  assertStringIncludes(corpo, "'entregues', v_saida");
  // a guarda da compra: so baixa se houver o bastante; senao a conclusao inteira recusa
  assertStringIncludes(corpo, "stock_increment >= v_ent.quantidade");
  assertStringIncludes(corpo, "estoque >= v_ent.quantidade");
  const codigo = corpo.replace(/--[^\n]*/g, "");
  // uma trava so por linha, na ordem da compra: variacoes por id, depois produtos por id
  assertEquals(codigo.split("FOR NO KEY UPDATE").length - 1, 2);
  assert(
    corpo.indexOf("FROM public.product_variants") <
      corpo.indexOf("FROM public.produtos"),
  );
  // todo nome de objeto qualificado (search_path vazio)
  for (const nu of [
    /(?<!DISTINCT) FROM (?!public\.|jsonb_|unnest|generate_series)[a-z_]+\b/g,
    / JOIN (?!public\.|LATERAL)[a-z_]+\b/g,
    / UPDATE (?!public\.)[a-z_]+ SET/g,
    / INSERT INTO (?!public\.)[a-z_]+/g,
  ])
    assertEquals(codigo.match(nu), null, `nome sem esquema: ${nu}`);
});

Deno.test("1683: a tabela nasce com RLS, leitura so do admin atual e nenhuma escrita aberta", () => {
  const mig = lerMig(NOME);
  assertStringIncludes(
    mig,
    "ALTER TABLE public.devolucao_itens_entregues ENABLE ROW LEVEL SECURITY;",
  );
  assertStringIncludes(
    mig,
    "REVOKE ALL ON TABLE public.devolucao_itens_entregues FROM PUBLIC, anon, authenticated, service_role;",
  );
  assertStringIncludes(
    mig,
    "GRANT SELECT ON TABLE public.devolucao_itens_entregues TO authenticated;",
  );
  assert(
    !/GRANT\s+(INSERT|UPDATE|DELETE|ALL)[^;]*devolucao_itens_entregues/i.test(
      mig,
    ),
  );
  assertStringIncludes(mig, "(SELECT public.rls_admin_atual())");
  assertStringIncludes(mig, "SET LOCAL lock_timeout = '5s';");
  assertStringIncludes(
    mig,
    "DROP FUNCTION IF EXISTS public.admin_devolucao_concluir(uuid, text, jsonb, numeric, text);",
  );
});

/**
 * Antes do CREATE TABLE a tabela pode nao existir: o PL/pgSQL planeja a expressao INTEIRA do IF, e um
 * `'public.devolucao_itens_entregues'::regclass` (constante) e' resolvido no plano, antes do curto-circuito do
 * `to_regclass(...) IS NOT NULL AND ...` — numa loja sem a tabela, 42P01 e a migration nem aplica (CI de 29/11, PR #2280).
 */
function castDaTabelaAntesDeCriar(sql: string): number {
  const cria = sql.indexOf(
    "CREATE TABLE IF NOT EXISTS public.devolucao_itens_entregues (",
  );
  assert(cria > 0, "o CREATE TABLE da tabela nova sumiu");
  return (
    sql.slice(0, cria).split("'public.devolucao_itens_entregues'::regclass")
      .length - 1
  );
}

Deno.test("1683: antes de criar a tabela, so to_regclass (cast constante quebra a loja sem a tabela)", () => {
  assertEquals(castDaTabelaAntesDeCriar(lerMig(NOME)), 0);
  // CONTROLE: o pre-voo com o cast (o texto que o CI derrubou com 42P01) e' reprovado.
  const comCast = lerMig(NOME).replace(
    "a.attrelid = to_regclass('public.devolucao_itens_entregues')",
    "a.attrelid = 'public.devolucao_itens_entregues'::regclass",
  );
  assertEquals(castDaTabelaAntesDeCriar(comCast), 1);
});

Deno.test("1683: fichas de rol fechado, aplicador, release, menu e prova viva registrados", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((lote: { versoes: string[] }) =>
    lote.versoes.includes("20261683000000"),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, ["20261683000000"]);
  assertEquals(lotes[0].consulta, A);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B);
  const rol =
    require("../scripts/publicacao/conferir-banco.cjs").ROL_FECHADO_POR_CONSULTA;
  for (const [ficha, n] of [
    [A, 5],
    [B, 4],
  ] as const) {
    const sql = lerRepo(`scripts/publicacao/consultas/${ficha}.sql`);
    const esperado = rol[ficha];
    assert(Array.isArray(esperado), `${ficha}: sem rol fechado`);
    assertEquals(esperado.length, n);
    for (const item of esperado) assertStringIncludes(sql, `'${item}'`);
    // so catalogo: nenhuma tabela de dado
    for (const dado of [
      "public.devolucoes ",
      "public.produtos ",
      "public.devolucao_itens_entregues ",
    ])
      assert(!sql.includes(`FROM ${dado}`), `${ficha} le ${dado}`);
    assertStringIncludes(
      lerRepo("scripts/frota/publicar-release.mjs"),
      `"${ficha}"`,
    );
    assertStringIncludes(
      lerRepo(".github/workflows/conferir-banco-da-loja.yml"),
      `- ${ficha}`,
    );
    assertEquals(
      lerRepo(".github/workflows/rpc-ci.yml").split(
        `"scripts/publicacao/consultas/${ficha}.sql"`,
      ).length - 1,
      2,
    );
  }
  assertStringIncludes(
    lerRepo(".github/workflows/rpc-ci.yml"),
    `node tests/banco/rodar-isolado.cjs ${VIVA}`,
  );
});

Deno.test("1683: o db-apply confere os marcadores no corpo desta e reprova o corpo de antes", () => {
  const { VERIFICACOES, avaliarChecagem } = require("../scripts/db-apply.cjs");
  const checagens = VERIFICACOES[NOME];
  assertEquals(
    checagens.map((c: { funcao: string }) => c.funcao).sort(),
    FUNCOES.map(([fn]) => fn).sort(),
  );
  const mig = lerMig(NOME);
  for (const c of checagens) {
    const linha = FUNCOES.find(([fn]) => fn === c.funcao);
    assert(linha);
    const depois = definicao(mig, c.funcao).corpo;
    const antes = definicao(lerMig(linha[1]), c.funcao).corpo;
    assertEquals(avaliarChecagem(depois, c).situacao, "verificada", c.funcao);
    assertEquals(avaliarChecagem(antes, c).situacao, "falhou", c.funcao);
  }
});
