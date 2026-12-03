"use strict";
/**
 * Prova VIVA das consultas 256a/256b (analise por categoria filtra pedidos antes: get_category_analytics com o CTE
 * `pedidos` antes de `itens`), com a migration 20261706000000 real. Mesmo molde do portao 198
 * (a-soma-das-categorias-fecha-no-centavo-portao-viva.cjs, conferencia-de-banco-comum.cjs): a base nasce do zero com SO
 * as migrations anteriores (a 20261620000000 no ar); a 256b (antes) fica POSITIVA e a 256a reprova SO o corpo; aplica a
 * 20261706000000 e a 256a fica POSITIVA nas 4 linhas (e a 198a e a 164a seguem positivas como ancestrais).
 *
 * Desenho da 256b (o mesmo da 198b): ela aceita o corpo VIGENTE (o da 1620) e tambem o NOVO, para uma reaplicacao
 * idempotente. Por isso, DEPOIS da migration, a 256b tambem fica POSITIVA.
 *
 * Depois, UM estrago por vez (cada um num savepoint) e SO a(s) linha(s) certa(s) vira `nao`: corpo com outro texto,
 * sobrecarga, SECURITY INVOKER, STABLE/IMMUTABLE, STRICT, search_path trocado/sem fixo/com configuracao a mais, funcao
 * apagada, anon/PUBLIC ganhando EXECUTE e authenticated perdendo EXECUTE.
 *
 * Dado que ja existia: um pedido pago de R$ 10,00 com itens de tres categorias, gravado antes da migration, fica byte a
 * byte depois dela, de reaplicar e do rollback-manual.
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/analise-por-categoria-filtra-pedidos-antes-portao-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");
const { estragosDeFuncao } = require("./conferencia-de-funcao-estragos.cjs");

const A = "256a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado";
const B = "256b-antes-analise-por-categoria-filtra-pedidos-antes-base-vigente";
const A198 = "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado";
const A164 = "164a-conferir-o-relatorio-de-categorias-sem-produto-aplicado";
const ARQUIVO = "20261706000000_analise_por_categoria_filtra_pedidos_antes.sql";
// eslint-disable-next-line security/detect-non-literal-fs-filename -- Caminho fixo do rollback-manual no repositorio.
const ROLLBACK_SQL = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    `rollback-manual-${ARQUIVO}`,
  ),
  "utf8",
);
const FN =
  "public.get_category_analytics(timestamp with time zone,timestamp with time zone)";
const U_CLI = "d2560000-0000-4000-8000-000000000001";
const PEDIDO = "d2560000-0000-4000-8000-000000000002";
const PRODUTOS = [
  ["d2560000-0000-4000-8000-000000000011", "Categoria A portao 256"],
  ["d2560000-0000-4000-8000-000000000012", "Categoria B portao 256"],
  ["d2560000-0000-4000-8000-000000000013", "Categoria C portao 256"],
];

const { rodarProva } = criarBancada({
  prefixo: "p256",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "Portao da analise por categoria filtra pedidos antes (256a/256b)",
});

rodarProva(async (H) => {
  const {
    MIGRATION,
    SQL,
    usar,
    criar,
    montarBase,
    emTransacao,
    isolado,
    consulta,
    item,
    sabotar,
    trocarCorpo,
    marcar,
  } = H;
  for (const extra of [A198, A164]) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename, security/detect-object-injection -- Nomes literais de consultas ancestrais do repositorio.
    SQL[extra] = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "scripts",
        "publicacao",
        "consultas",
        `${extra}.sql`,
      ),
      "utf8",
    );
  }

  /** Sabota o corpo vivo e exige que o pre-voo recuse com B1_BASELINE_DIVERGENT sem escrever. */
  async function recusarSemEscrever(c, sqlAlvo, rotulo) {
    await isolado(c, async () => {
      await trocarCorpo(c, FN);
      const lerHash = async () =>
        (
          await c.query(
            "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_catalog.pg_proc WHERE oid = to_regprocedure($1)",
            [FN],
          )
        ).rows[0].h;
      const hashSabotado = await lerHash();
      let erroRecebido = null;
      await c.query("SAVEPOINT recusa_preflight");
      try {
        await c.query(sqlAlvo);
      } catch (erro) {
        erroRecebido = erro;
        await c.query("ROLLBACK TO SAVEPOINT recusa_preflight");
      } finally {
        await c.query("RELEASE SAVEPOINT recusa_preflight");
      }
      assert.ok(
        erroRecebido,
        `${rotulo}: esperava B1_BASELINE_DIVERGENT mas aplicou`,
      );
      assert.match(
        erroRecebido.message,
        /B1_BASELINE_DIVERGENT/,
        `${rotulo}: erro inesperado (${erroRecebido.message})`,
      );
      assert.equal(
        await lerHash(),
        hashSabotado,
        `${rotulo}: corpo mudou apesar da recusa`,
      );
    });
    marcar(rotulo);
  }
  const i = {
    controle: item(A, "controle: funcoes de public"),
    corpo: item(A, "get_category_analytics: corpo exato"),
    attrs: item(A, "get_category_analytics: assinatura e atributos"),
    acl: item(A, "get_category_analytics: EXECUTE permitido"),
  };
  for (const [k, v] of Object.entries(i)) {
    assert.equal(item(B, v.slice(0, 36)), v, `${k}: a 256b tem o mesmo rol`);
  }

  const antes = await montarBase();
  await usar(antes, async (c) => {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, 'cliente@portao256.teste', '{}'::jsonb)",
      [U_CLI],
    );
    await c.query(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Cliente Prova', 'customer')",
      [U_CLI],
    );
    await c.query(
      `INSERT INTO public.marketplace_orders
         (id,user_id,customer_name,customer_data,total,subtotal,shipping,status,canal,payment_method,payment_status,paid_at,
          pagamento_recebido_em,gateway_payment_id,valor_estornado)
       VALUES ($1,$2,'Fixture 256','{}',10,3,7,'delivered','online','online','pago',now(),now(),'ORD256',0)`,
      [PEDIDO, U_CLI],
    );
    for (const [produto, categoria] of PRODUTOS) {
      await c.query(
        `INSERT INTO public.produtos (id, nome, categoria, preco_venda, custo, estoque, ativo)
         VALUES ($1, 'Produto prova 256', $2, 1, 0, 10, true)`,
        [produto, categoria],
      );
      await c.query(
        `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
         VALUES ($1, $2, 'Produto prova 256', 1, 1)`,
        [PEDIDO, produto],
      );
    }
  });
  const dadosDoPedido = async (c) => ({
    pedido: (
      await c.query("SELECT * FROM public.marketplace_orders WHERE id = $1", [
        PEDIDO,
      ])
    ).rows,
    itens: (
      await c.query(
        "SELECT * FROM public.marketplace_order_items WHERE order_id = $1 ORDER BY id",
        [PEDIDO],
      )
    ).rows,
    produtos: (
      await c.query(
        "SELECT * FROM public.produtos WHERE id = ANY($1::uuid[]) ORDER BY id",
        [PRODUTOS.map(([id]) => id)],
      )
    ).rows,
  });

  const comuns = estragosDeFuncao({
    fn: FN,
    nome: "get_category_analytics",
    volatilidade: "v",
    trocarCorpo,
    corpo: [i.corpo],
    estrutura: [i.attrs],
    drop: [i.corpo, i.attrs, i.acl],
    anon: [i.acl],
    publico: [i.acl],
    authSem: [i.acl],
    authCom: null,
    servicoCom: null,
    dono: [],
    prefixoPapel: "p256",
  });

  // ---------- ANTES: 256b positiva; 256a reprova so o corpo ----------
  await usar(antes, (c) =>
    emTransacao(c, async () => {
      await consulta(c, B);
      await consulta(c, A, [i.corpo]);
      for (const [rotulo, sql, itens] of comuns) {
        await sabotar(c, rotulo, B, sql, itens);
      }
      await recusarSemEscrever(
        c,
        MIGRATION,
        "pre-voo da 20261706000000 recusa corpo desconhecido com B1_BASELINE_DIVERGENT sem escrever",
      );
    }),
  );
  marcar(
    "256b positiva (4 linhas) e 256a reprova SO o corpo na base criada com as migrations anteriores a 20261706000000",
  );

  // ---------- DEPOIS ----------
  const depois = await criar("depois", antes);
  await usar(depois, (c) =>
    emTransacao(c, async () => {
      const antesDaMigration = await dadosDoPedido(c);
      assert.equal(antesDaMigration.pedido.length, 1, "o pedido ja existia");
      assert.equal(antesDaMigration.itens.length, 3, "os itens ja existiam");
      await c.query(MIGRATION);
      await consulta(c, A);
      await consulta(c, B);
      await consulta(c, A198);
      await consulta(c, A164);
      marcar(
        "256a positiva (4 linhas), 256b positiva (reaplicacao idempotente), e ancestrais 198a e 164a positivas com a 1706 no ar",
      );
      assert.deepEqual(await dadosDoPedido(c), antesDaMigration);
      marcar(
        "dado que ja existia: o pedido, os itens e os produtos ficam byte a byte depois da migration",
      );
      await c.query(MIGRATION);
      await consulta(c, A);
      await c.query(MIGRATION.replace(/\r?\n/g, "\r\n"));
      await consulta(c, A);
      assert.deepEqual(await dadosDoPedido(c), antesDaMigration);
      marcar(
        "reaplicar a 20261706000000 (LF e CRLF) deixa a 256a positiva e os dados intactos (idempotente)",
      );
      for (const [rotulo, sql, itens] of comuns) {
        await sabotar(c, rotulo, A, sql, itens);
      }
      await sabotar(
        c,
        "corpo de get_category_analytics com outro texto, visto pela 256b depois da migration",
        B,
        (cc) => trocarCorpo(cc, FN),
        [i.corpo],
      );
      await recusarSemEscrever(
        c,
        ROLLBACK_SQL,
        "pre-voo do rollback-manual da 20261706000000 recusa corpo desconhecido com B1_BASELINE_DIVERGENT sem escrever",
      );
      await c.query(ROLLBACK_SQL);
      await consulta(c, B);
      await consulta(c, A, [i.corpo]);
      await consulta(c, A198);
      await c.query(ROLLBACK_SQL.replace(/\r?\n/g, "\r\n"));
      await consulta(c, B);
      await consulta(c, A, [i.corpo]);
      assert.deepEqual(await dadosDoPedido(c), antesDaMigration);
      marcar(
        "rollback-manual da 20261706000000 (LF e CRLF) devolve a 1620 (256b e 198a positivas, 256a reprova so o corpo) com dados intactos",
      );
    }),
  );
});
